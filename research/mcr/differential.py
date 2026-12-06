"""Replay Python decisions through the pinned official C++ judge."""

import argparse
from collections import Counter
import json
from pathlib import Path
import select
import subprocess
import sys

from arena import wall_hash
from build_oracle import OFFICIAL_COMMIT, sha256
from environment import ENVIRONMENT_VERSION, MahjongEnvironment
from reference import tile_code


CODE_TO_TILE = {tile_code(tile): tile for tile in range(34)}


class Difference(AssertionError):
    def __init__(self, field, python, official):
        self.details = dict(field=field, python=python, official=official)
        super().__init__(json.dumps(self.details, ensure_ascii=False))


def equal(field, python, official):
    if python != official:
        raise Difference(field, python, official)


class CppOracle:
    def __init__(self, binary):
        binary = Path(binary).resolve()
        self.provenance = json.loads(binary.with_suffix(".provenance.json").read_text())
        if self.provenance["officialCommit"] != OFFICIAL_COMMIT or self.provenance["binarySha256"] != sha256(binary):
            raise ValueError("oracle provenance does not match pinned source/binary")
        self.process = subprocess.Popen([str(binary)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, text=True, bufsize=1)

    def request(self, payload):
        self.process.stdin.write(json.dumps(payload) + "\n")
        self.process.stdin.flush()
        if not select.select([self.process.stdout], [], [], 30)[0]:
            raise RuntimeError("official judge timeout")
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("official judge exited unexpectedly")
        response = json.loads(line)
        if "error" in response:
            raise RuntimeError(response["error"])
        return response

    def close(self):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()
        self.process.stderr.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def counts(codes):
    result = [0] * 34
    for code in codes:
        result[CODE_TO_TILE[code]] += 1
    return result


def canonical_pack(pack, seat):
    tile = CODE_TO_TILE[pack["tile"]]
    if pack["type"] == "CHI":
        return dict(type="chow", tiles=[tile - 1, tile, tile + 1], open=True,
                    source=(seat - 1) % 4, claimedTile=tile + pack["offer"] - 1)
    kong = pack["type"] == "GANG"
    return dict(type="kong" if kong else "pong", tiles=[tile] * (4 if kong else 3),
                open=not (kong and pack["offer"] == seat), source=pack["offer"] if pack["offer"] != seat else None)


def python_pack(meld, seat):
    result = dict(type=meld["type"], tiles=meld["tiles"], open=meld.get("open", True),
                  source=(seat + {"left": -1, "opposite": 2, "right": 1}[meld["fromPlayer"]]) % 4
                  if meld.get("fromPlayer") else None)
    if meld["type"] == "chow":
        result["claimedTile"] = meld["claimedTile"]
    return result


class DifferentialGame:
    def __init__(self, oracle, wall, round_wind=0):
        self.oracle = oracle
        self.env = MahjongEnvironment(wall, round_wind)
        self.initdata = dict(walltiles=" ".join(tile_code(tile) for tile in wall), quan=round_wind, srand=0)
        self.log = []
        self.checks = 0
        self.events = Counter()
        self.output = self._request()
        equal("init.action", "INIT", self.output["output"]["display"]["action"])
        self.output = self._advance({})
        equal("deal.action", "DEAL", self.output["output"]["display"]["action"])
        self._compare(undo_draw=True)
        self.output = self._advance({})
        self._compare()
        self.pending_claim = None

    def _request(self):
        return self.oracle.request(dict(initdata=self.initdata, log=self.log))

    def _advance(self, responses):
        self.log += [self.output["output"], {str(seat): dict(verdict="OK", response=responses.get(seat, "PASS"))
                                            for seat in range(4)}]
        response = self._request()
        self.events[response["output"]["display"]["action"]] += 1
        return response

    def _compare(self, undo_draw=False):
        env, packet = self.env, self.output
        output, state = packet["output"], packet["state"]
        display = output["display"]
        terminal = env.result is not None
        if terminal:
            equal("terminal.command", "finish", output["command"])
            equal("terminal.scores", env.result["scores"], [output["content"][str(seat)] for seat in range(4)])
            equal("terminal.action", "HU" if env.result["winner"] is not None else "HUANG", display["action"])
            if env.result["winner"] is not None:
                equal("terminal.winner", env.result["winner"], display["player"])
                equal("terminal.fan", env.result["scoring"]["totalFan"], display["fanCnt"])
                equal("terminal.patterns", sorted((p["name"], p["count"], p["fan"]) for p in env.result["scoring"]["patterns"]),
                      sorted((p["name"], p["cnt"], p["value"]) for p in display["fan"]))
        else:
            equal("command", "request", output["command"])
        if not terminal and not undo_draw:
            expected_stage = env.current + (4 if env.phase == "respond" else 8 if env.phase == "robKong" else 0)
            equal("roundStage", expected_stage, state["roundStage"])
            equal("event.action", {"draw": "DRAW", "robKong": "BUGANG", "respond":
                  {"discard": "PLAY", "pong": "PENG", "chow": "CHI"}.get(env.events[-2]["type"] if len(env.events) > 1 else "", "PLAY")}[env.phase], display["action"])
            equal("event.player", env.current, display["player"])
            equal("event.tile", tile_code(env.drawn_tile if env.phase == "draw" else env.pending["tile"]), display["tile"])
        for seat in range(4):
            official = state["players"][seat]
            hand = counts(official["hand"])
            packs = [canonical_pack(pack, seat) for pack in official["pack"]]
            wall = [CODE_TO_TILE[code] for code in official["wall"]]
            if terminal and env.result["winner"] == seat:
                hand[CODE_TO_TILE[state["lastTile"]]] += 1
            elif not terminal and not undo_draw and env.phase == "draw" and seat == env.current:
                hand[CODE_TO_TILE[state["lastTile"]]] += 1  # C++ stores draw separately.
            if env.phase == "robKong" and seat == env.current:
                tile = CODE_TO_TILE[state["lastTile"]]
                pack = next(pack for pack in packs if pack["type"] == "kong" and pack["tiles"][0] == tile)
                pack.update(type="pong", tiles=[tile] * 3)  # C++ commits add-kong before the Hu window.
            expected_hand = env.hands[seat].copy()
            expected_wall = env.walls[seat].copy()
            if undo_draw and seat == env.current:
                expected_hand[env.drawn_tile] -= 1
                expected_wall.append(env.drawn_tile)
            equal("hand.{}".format(seat), expected_hand, hand)
            equal("packs.{}".format(seat), [python_pack(pack, seat) for pack in env.melds[seat]], packs)
            equal("wall.{}".format(seat), expected_wall, wall)
        shown = env._shown_counts()
        if not terminal and env.phase == "respond":
            shown[env.pending["tile"]] -= 1
        if env.phase == "robKong":
            shown[CODE_TO_TILE[state["lastTile"]]] += 1
        equal("shownTiles", shown, [state.get("shown", {}).get(tile_code(tile), 0) for tile in range(34)])
        if not terminal and not undo_draw:
            for seat in env.players_to_act:
                equal("canHu.{}".format(seat), dict(type="hu") in env.legal_actions(seat), display["canHu"][seat] >= 8)
        self.checks += 1

    def step(self, moves):
        env = self.env
        previous_phase = env.phase
        responses = {}
        for seat, action in moves.items():
            kind = action["type"]
            if kind in ("hu", "pass"):
                responses[seat] = kind.upper()
            elif kind in ("discard", "concealedKong", "addedKong"):
                responses[seat] = {"discard": "PLAY", "concealedKong": "GANG", "addedKong": "BUGANG"}[kind] + " " + tile_code(action["tile"])
            elif kind == "meldedKong":
                responses[seat] = "GANG"
            else:
                # Losing claims are ignored when Hu is selected; supply a hypothetical discard.
                remaining = env.hands[seat].copy()
                consumed = action["tiles"].copy() if kind == "chow" else [action["tile"]] * 3
                consumed.remove(env.pending["tile"])
                for tile in consumed:
                    remaining[tile] -= 1
                discard = next(tile for tile, count in enumerate(remaining) if count > 0)
                responses[seat] = ("CHI " + tile_code(action["tiles"][1]) if kind == "chow" else "PENG") + " " + tile_code(discard)
        env.step(moves)
        env.assert_invariants()
        if env.phase == "discard" and env.result is None:
            self.pending_claim = responses
            return
        if previous_phase == "discard":
            responses = self.pending_claim
            seat = env.current
            responses[seat] = " ".join(responses[seat].split()[:-1]) + " " + tile_code(env.pending["tile"])
            self.pending_claim = None
        self.output = self._advance(responses)
        if env.result is None and self.output["output"]["display"]["action"] == "GANG":
            equal("kong.player", env.current, self.output["output"]["display"]["player"])
            selected = moves[env.current]
            equal("kong.tile", tile_code(selected["tile"]), self.output["output"]["display"]["tile"])
            self.output = self._advance({})  # Official broadcast acknowledgement before replacement draw.
        self._compare()


def check_replay(oracle, wall, actions, round_wind=0):
    game = DifferentialGame(oracle, wall, round_wind)
    for index, moves in enumerate(actions):
        try:
            game.step({int(seat): action for seat, action in moves.items()})
        except Difference as error:
            error.details.update(step=index, wallHash=wall_hash(wall), officialPacket=game.output)
            raise
    if game.env.result is None:
        raise ValueError("incomplete replay")
    return dict(checks=game.checks, events=dict(game.events), result=game.env.result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--oracle", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True, help="arena report with replays")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    source = json.loads(args.report.read_text())
    records, failures = [], []
    with CppOracle(args.oracle) as oracle:
        for group in source["groups"]:
            wall = source["walls"][group["wallIndex"]]
            equal("wallHash", group["wallHash"], wall_hash(wall))
            for index, game in enumerate(group["games"]):
                try:
                    checked = check_replay(oracle, wall, game["actions"], source["config"]["roundWind"])
                    equal("savedResult", game["result"], checked["result"])
                    records.append(dict(wallIndex=group["wallIndex"], gameIndex=index, checks=checked["checks"], events=checked["events"]))
                except Difference as error:
                    failures.append(dict(wallIndex=group["wallIndex"], gameIndex=index, **error.details))
            print("wall {}: {} passed, {} failed".format(group["wallIndex"], len(records), len(failures)), file=sys.stderr, flush=True)
        report = dict(schemaVersion=1, environmentVersion=ENVIRONMENT_VERSION,
                      official=oracle.provenance, inputSha256=sha256(args.report),
                      gamesPassed=len(records), gamesFailed=len(failures),
                      stateChecks=sum(record["checks"] for record in records), records=records, failures=failures)
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({key: report[key] for key in ("gamesPassed", "gamesFailed", "stateChecks")}))
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(main())
