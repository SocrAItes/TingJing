"""Import complete Botzone JSON logs through the independent TingJing MCR engine."""

import argparse
from collections import Counter
from copy import deepcopy
import gzip
import json
from pathlib import Path

from dataset import CODES, digest, fingerprint
from differential import CppOracle, Difference, check_replay
from environment import ENVIRONMENT_VERSION, MahjongEnvironment
from fetch_botzone import GOLDEN_NAME, verify
from reference import ENGINE_VERSION, RULESET_ID, tile_code


SEATS = {str(seat) for seat in range(4)}


def exact(field, actual, recorded):
    # JSON comparisons must distinguish booleans/floats from integer protocol fields.
    if json.dumps(actual, sort_keys=True, allow_nan=False) != json.dumps(recorded, sort_keys=True, allow_nan=False):
        raise Difference(field, actual, recorded)


def four_responses(responses):
    if not isinstance(responses, dict) or set(responses) != SEATS:
        raise ValueError("provide all four recorded seat responses")
    if any(not isinstance(value, str) or len(value) > 128 for value in responses.values()):
        raise ValueError("responses must be short action strings")


class BotzoneEngine:
    """Protocol adapter: reset/step depend on walls and responses, never logged displays."""

    def reset(self, wall, quan, srand):
        if type(srand) is not int:
            raise ValueError("srand must be an integer")
        self.wall = [CODES[code] for code in wall]
        self.env = MahjongEnvironment(self.wall, quan)
        self.seed = srand
        self.kind = "INIT"
        self.kong_tile = None
        self.chow_middle = None
        self.trace = []
        return self.frame()

    def frame(self):
        env, kind = self.env, self.kind
        display = dict(action=kind, canHu=[-4] * 4, tileCnt=[len(wall) for wall in env.walls])
        requests = {}
        if kind in ("INIT", "DEAL"):
            display["tileCnt"] = [21] * 4
            if kind == "INIT":
                display.update(quan=env.round_wind, srand=self.seed, canHu=[0] * 4)
                requests = {str(s): "0 {} {}".format(s, env.round_wind) for s in range(4)}
            else:
                hands = [[tile_code(self.wall[s * 34 + 33 - i]) for i in range(13)] for s in range(4)]
                display["hand"] = hands
                requests = {str(s): "1 0 0 0 0 " + " ".join(hands[s]) for s in range(4)}
        elif kind in ("HU", "HUANG"):
            if kind == "HU":
                scoring = env.result["scoring"]
                display.update(player=env.result["winner"], score=env.result["scores"].copy(),
                               fanCnt=scoring["totalFan"],
                               fan=[dict(name=p["name"], value=p["fan"], cnt=p["count"]) for p in scoring["patterns"]])
        else:
            seat = env.current
            tile = self.kong_tile if kind == "GANG" else env.drawn_tile if kind == "DRAW" else env.pending["tile"]
            display.update(player=seat, tile=tile_code(tile))
            message = "3 {} {}".format(seat, kind)
            if kind == "CHI":
                display["tileCHI"] = tile_code(self.chow_middle)
                message += " " + display["tileCHI"]
            if kind != "GANG":
                if kind != "DRAW":
                    message += " " + tile_code(tile)
                for player in env.players_to_act:
                    score = env._score(player, legal_only=False)
                    display["canHu"][player] = score["totalFan"] if score and score["isWinning"] else -3
            else:
                # Python has already drawn the replacement; Botzone broadcasts
                # the kong and requires PASS acknowledgements before that draw.
                display["tileCnt"][seat] += 1
            requests = {str(s): "2 " + tile_code(tile) if kind == "DRAW" and s == seat else message for s in range(4)}
        return dict(requests=requests, display=display)

    def _move(self, player, response):
        env = self.env
        fields = response.split()
        if not fields:
            raise ValueError("empty action string")
        kind = fields[0]
        followup = None
        if kind in ("PASS", "HU") and len(fields) == 1:
            action = dict(type=kind.lower())
        elif kind in ("PLAY", "BUGANG") and len(fields) == 2:
            action = dict(type="discard" if kind == "PLAY" else "addedKong", tile=CODES[fields[1]])
        elif kind == "GANG" and len(fields) == (2 if env.phase == "draw" else 1):
            action = dict(type="concealedKong" if env.phase == "draw" else "meldedKong",
                          tile=CODES[fields[1]] if env.phase == "draw" else env.pending["tile"])
        elif kind in ("PENG", "CHI") and len(fields) == (2 if kind == "PENG" else 3) and env.phase == "respond":
            if kind == "PENG":
                action = dict(type="pong", tile=env.pending["tile"])
            else:
                middle = CODES[fields[1]]
                action = dict(type="chow", tiles=[middle - 1, middle, middle + 1])
            followup = dict(type="discard", tile=CODES[fields[-1]])
        else:
            raise ValueError("unsupported action at this phase: " + response)
        if action not in env.legal_actions(player):
            raise ValueError("illegal recorded action for seat {}: {}".format(player, response))
        if followup:
            consumed = action["tiles"].copy() if kind == "CHI" else [action["tile"]] * 3
            consumed.remove(env.pending["tile"])
            remaining = env.hands[player].copy()
            for tile in consumed:
                remaining[tile] -= 1
            if remaining[followup["tile"]] <= 0:
                raise ValueError("claim's embedded discard is not in the remaining hand")
        return action, followup

    def _apply(self, moves):
        self.env.step(moves)
        self.env.assert_invariants()
        self.trace.append(deepcopy(moves))

    def step(self, responses):
        four_responses(responses)
        if self.kind in ("HU", "HUANG"):
            raise ValueError("cannot step after terminal event")
        if self.kind in ("INIT", "DEAL", "GANG"):
            if any(value != "PASS" for value in responses.values()):
                raise ValueError("initialization/kong acknowledgement must be PASS")
            self.kind = "DEAL" if self.kind == "INIT" else "DRAW"
            return self.frame()
        env = self.env
        for seat in range(4):
            if seat not in env.players_to_act and responses[str(seat)] != "PASS":
                raise ValueError("inactive seat must PASS")
        parsed = {seat: self._move(seat, responses[str(seat)]) for seat in env.players_to_act}
        self._apply({seat: pair[0] for seat, pair in parsed.items()})
        if env.result is not None:
            self.kind = "HUANG" if env.result["winner"] is None else "HU"
        elif env.phase == "discard":
            claim, followup = parsed[env.current]
            self.chow_middle = claim["tiles"][1] if claim["type"] == "chow" else None
            self._apply({env.current: followup})
            self.kind = "CHI" if claim["type"] == "chow" else "PENG"
        elif env.phase == "respond":
            self.kind = "PLAY"
        elif env.phase == "robKong":
            self.kind = "BUGANG"
        elif parsed.get(env.current, ({},))[0].get("type") in ("concealedKong", "meldedKong"):
            self.kind = "GANG"
            self.kong_tile = parsed[env.current][0]["tile"]
        else:
            self.kind = "DRAW"
        return self.frame()


def normalize(record):
    if not isinstance(record, dict):
        raise ValueError("game must be a JSON object")
    if "turns" in record:
        return deepcopy(record)
    log = record.get("log")
    log = json.loads(log) if isinstance(log, str) else log
    if not isinstance(log, list) or len(log) < 5 or len(log) % 2 != 1:
        raise ValueError("raw Botzone log must alternate judge output and four-seat responses")
    init = record.get("initdata", {})
    init = json.loads(init) if isinstance(init, str) else init
    if not isinstance(init, dict):
        raise ValueError("initdata must be a JSON object")
    wall = record.get("wall", init.get("walltiles"))
    if wall is None:
        raise ValueError("complete original wall required: provide wall or initdata.walltiles; no wall tail is invented")
    turns = []
    for index in range(0, len(log), 2):
        judge = log[index]
        if not isinstance(judge, dict):
            raise ValueError("judge packet must be an object")
        if judge.get("verdict", "OK") != "OK":
            raise ValueError("non-OK judge verdict")
        output = judge.get("output", judge)
        if not isinstance(output, dict) or not isinstance(output.get("display"), dict):
            raise ValueError("judge display must be an object")
        turn = dict(display=deepcopy(output["display"]))
        terminal = index == len(log) - 1
        if output.get("command") != ("finish" if terminal else "request"):
            raise ValueError("missing/incorrect judge command")
        if not terminal:
            turn["request"] = deepcopy(output["content"])
            four_responses({seat: "PASS" for seat in log[index + 1]})
            responses = {}
            for seat, packet in log[index + 1].items():
                if not isinstance(packet, dict):
                    raise ValueError("player packet must contain response/verdict fields")
                if packet.get("verdict", "OK") != "OK":
                    raise ValueError("non-OK player verdict")
                responses[seat] = packet["response"]
            turn["responses"] = responses
        turns.append(turn)
    terminal_scores = [output["content"][str(s)] for s in range(4)]
    return dict(game_id=record.get("match_id", record.get("game_id", fingerprint(log)[:24])),
                wall=wall.split() if isinstance(wall, str) else wall,
                quan=init.get("quan", turns[0]["display"]["quan"]),
                srand=init.get("srand", turns[0]["display"]["srand"]), turns=turns,
                players=deepcopy(record.get("players", [])), terminalScores=terminal_scores,
                tags=deepcopy(record.get("tags", [])))


def canonical_display(display):
    value = deepcopy(display)
    if "fan" in value:
        value["fan"] = sorted(value["fan"], key=lambda item: (item["name"], item["value"], item["cnt"]))
    return value


def import_record(record, oracle=None):
    record = normalize(record)
    engine = BotzoneEngine()
    output = engine.reset(record["wall"], record["quan"], record["srand"])
    turns = record["turns"]
    if not isinstance(turns, list) or not turns:
        raise ValueError("recorded turns required")
    for index, turn in enumerate(turns):
        try:
            exact("display", canonical_display(output["display"]), canonical_display(turn["display"]))
            exact("requests", output["requests"], turn.get("request", {}))
            if index < len(turns) - 1:
                output = engine.step(turn["responses"])
            elif "responses" in turn:
                raise ValueError("terminal event must not have responses")
        except Difference as error:
            error.details.update(gameId=record["game_id"], turn=index)
            raise
        except (ValueError, KeyError, TypeError) as error:
            raise ValueError("turn {}: {}".format(index, error)) from error
    env = engine.env
    if env.result is None or output["display"]["action"] not in ("HU", "HUANG"):
        raise ValueError("incomplete replay")
    result = env.result
    if "terminalScores" in record:
        exact("terminal.content", result["scores"], record["terminalScores"])
    if "expected" in record:
        scoring = result.get("scoring", {})
        expected = dict(ending="draw" if result["winner"] is None else "zimo" if result["reason"] == "SELF_DRAW" else "ron",
                        winner=result["winner"], discarder=result.get("source"),
                        qianggang=result["reason"] == "ROBBING_KONG", scores=result["scores"],
                        fan_total=scoring.get("totalFan", 0),
                        fan=sorted([[p["name"], p["fan"], p["count"]] for p in scoring.get("patterns", [])]))
        supplied = deepcopy(record["expected"])
        supplied["fan"] = sorted(supplied["fan"])
        exact("expected", expected, supplied)
    replay = dict(gameId=record["game_id"], wall=list(env.initial_wall), roundWind=env.round_wind,
                  actions=deepcopy(engine.trace), result=deepcopy(result), wallSource="recorded-complete",
                  players=deepcopy(record.get("players", [])), tags=record.get("tags", []),
                  knownDiscrepancy=deepcopy(record.get("known_discrepancy")))
    checked = check_replay(oracle, replay["wall"], replay["actions"], replay["roundWind"]) if oracle else None
    if checked:
        exact("cpp.result", result, checked["result"])
    return replay, dict(gameId=replay["gameId"], protocolTurns=len(turns), environmentSteps=len(engine.trace),
                        cppStateChecks=checked["checks"] if checked else 0, tags=replay["tags"])


def parse_records(content):
    content = content.removeprefix("\ufeff")
    try:
        value = json.loads(content)
    except json.JSONDecodeError:
        return [json.loads(line) for line in content.splitlines() if line.strip()]
    return value if isinstance(value, list) else [value]


def read_records(path):
    path = Path(path)
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8-sig") as stream:
        return parse_records(stream.read())


def validate_file(path, directory, oracle_path=None, golden=False):
    path, directory = Path(path), Path(directory)
    provenance = verify(path.parent) if golden else None
    if golden and path.name != GOLDEN_NAME:
        raise ValueError("golden mode requires the pinned golden filename")
    source = dict(format="botzone-json-v1", sha256=digest(path), labelSource="external-recorded", dataset=provenance)
    records = read_records(path)
    if not records:
        raise ValueError("input contains no games")
    directory.mkdir(parents=True, exist_ok=True)
    passed, failures, replays, ids = [], [], [], set()
    oracle = CppOracle(oracle_path) if oracle_path else None
    try:
        for index, record in enumerate(records):
            try:
                replay, checked = import_record(record, oracle)
                if replay["gameId"] in ids:
                    raise ValueError("duplicate game ID")
                ids.add(replay["gameId"])
                replays.append(dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                                    engineVersion=ENGINE_VERSION, source=source, **replay))
                passed.append(checked)
            except (ValueError, KeyError, TypeError, IndexError, AssertionError) as error:
                failures.append(dict(index=index, gameId=record.get("game_id", record.get("match_id")) if isinstance(record, dict) else None,
                                     error=error.details if isinstance(error, Difference) else str(error)))
    finally:
        if oracle:
            oracle.close()
    tags = dict(Counter(tag for record in passed for tag in record["tags"]))
    if golden:
        expected = json.loads((path.parent / "TAGS_SUMMARY.json").read_text())
        if len(records) != expected["n_golden"] or sorted(ids) != sorted(expected["golden_game_ids"]) or tags != expected["tag_counts_golden"]:
            failures.append(dict(error="golden game IDs/tag coverage differs from the pinned manifest"))
    report = dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                  engineVersion=ENGINE_VERSION, adapterSha256=digest(Path(__file__)),
                  source=source, gamesPassed=len(passed), gamesFailed=len(failures),
                  protocolTurns=sum(item["protocolTurns"] for item in passed),
                  environmentSteps=sum(item["environmentSteps"] for item in passed),
                  cppStateChecks=sum(item["cppStateChecks"] for item in passed), tagCoverage=tags,
                  official=oracle.provenance if oracle else None, records=passed, failures=failures)
    for name, value in (("replays.jsonl", "".join(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n" for item in replays)),
                        ("report.json", json.dumps(report, ensure_ascii=False, indent=2) + "\n")):
        partial = directory / (name + ".partial")
        partial.write_text(value, encoding="utf-8")
        partial.replace(directory / name)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--input", type=Path, help="single JSON game, JSON array, JSONL, or JSONL.gz")
    source.add_argument("--golden-dir", type=Path, help="verified directory from fetch_botzone.py")
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--oracle", type=Path, help="also replay every imported game through the official C++ judge")
    args = parser.parse_args()
    try:
        path = args.golden_dir / GOLDEN_NAME if args.golden_dir else args.input
        report = validate_file(path, args.out_dir, args.oracle, golden=args.golden_dir is not None)
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        parser.exit(1, "botzone-json: {}\n".format(error))
    print(json.dumps({key: report[key] for key in ("gamesPassed", "gamesFailed", "protocolTurns", "cppStateChecks")}, ensure_ascii=False))
    return int(bool(report["gamesFailed"]))


if __name__ == "__main__":
    raise SystemExit(main())
