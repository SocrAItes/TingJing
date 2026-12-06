"""Fetch recorded games and export visible, group-split behavior-cloning data."""

import argparse
from collections import Counter
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import shutil
import urllib.request
import zipfile

from environment import ENVIRONMENT_VERSION, MahjongEnvironment
from reference import ENGINE_VERSION, RULESET_ID, tile_code


COURSE_COMMIT = "08b9a07cfd5cbca8666561e003ca04b58b343e1e"
COURSE_URL = ("https://raw.githubusercontent.com/zhuozhiyongde/Fundamentals-of-Artificial-Intelligence-2024Spring-PKU/"
              + COURSE_COMMIT + "/Homework/10-Mahjong/handout/Mahjong.zip")
ARCHIVE_HASH = "ff906159e4e1b6df77ec3c61694194f48835fcb473118974ca18b093743f6ba1"
DATA_HASHES = {"data.txt": "2a95ba17a058fe3fbf2c240abbd3e05a88ee95a215cf8cb6c00ea4ff5193441b",
               "sample.txt": "3ee272a04583afe4b036863d309df61542bc49c151fb30e36217ef9462f26f32"}
CODES = {tile_code(tile): tile for tile in range(34)}
VISIBLE_FIELDS = ("observationVersion", "phase", "player", "seatWind", "roundWind", "currentPlayer",
                  "concealedHand", "melds", "discards", "remainingWallCounts", "concealedCounts",
                  "pending", "drawnTile", "legalActions")


def digest(path):
    value = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def fetch_course(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    archive_path = directory / "course-mahjong.zip"
    if not archive_path.exists():
        partial = archive_path.with_suffix(".zip.part")
        with urllib.request.urlopen(COURSE_URL, timeout=60) as response, partial.open("wb") as output:
            shutil.copyfileobj(response, output)
        partial.replace(archive_path)
    if digest(archive_path) != ARCHIVE_HASH:
        raise ValueError("course archive checksum mismatch")
    with zipfile.ZipFile(archive_path) as archive:
        for name, expected in DATA_HASHES.items():
            path = directory / name
            if not path.exists() or digest(path) != expected:
                with archive.open("handout/code/data/" + name) as source, path.open("wb") as output:
                    shutil.copyfileobj(source, output)
            if digest(path) != expected:
                raise ValueError("extracted data checksum mismatch: " + name)
    provenance = dict(url=COURSE_URL, commit=COURSE_COMMIT, archiveSha256=ARCHIVE_HASH,
                      files=DATA_HASHES, declaredMatches=98209, labelSource="external-recorded",
                      note="Public course archive; individual player identities are not verified.")
    (directory / "source.json").write_text(json.dumps(provenance, indent=2) + "\n")
    return provenance


def read_botzone(path):
    block = []
    with Path(path).open(encoding="utf-8-sig") as stream:
        for line in stream:
            line = line.strip()
            if not line:
                continue
            if line.startswith("Match ") and block:
                yield block
                block = []
            block.append(line)
    if block:
        yield block


def parse_botzone(block):
    if not block or not block[0].startswith("Match "):
        raise ValueError("game must start with Match")
    match_id = block[0].split()[1]
    wind, hands, events, fan, scores, draw = None, {}, [], None, None, False
    for line in block[1:]:
        fields = line.split()
        if fields[0] == "Wind":
            wind = int(fields[1])
        elif fields[0] == "Fan":
            fan = int(fields[1])
        elif fields[0] == "Score":
            scores = list(map(int, fields[1:]))
        elif fields[0] == "Huang":
            draw = True
        elif fields[0] == "Player":
            if fields[2] == "Deal":
                seat = int(fields[1])
                if seat in hands:
                    raise ValueError("duplicate Deal")
                hands[seat] = [CODES[code] for code in fields[3:]]
            else:
                parts = []
                for segment in line.split(" Ignore "):
                    tokens = segment.split()
                    if len(tokens) != 4 or tokens[0] != "Player":
                        raise ValueError("invalid recorded event: " + line)
                    parts.append(dict(player=int(tokens[1]), type=tokens[2].upper(), tile=CODES[tokens[3]]))
                events.append(parts)
        else:
            raise ValueError("unknown record line: " + line)
    if set(hands) != set(range(4)) or any(len(hand) != 13 for hand in hands.values()):
        raise ValueError("four 13-tile deals required")
    if wind not in range(4) or scores is None or len(scores) != 4 or (not draw and fan is None):
        raise ValueError("missing wind/final score/fan")
    return dict(gameId=match_id, wind=wind, hands=hands, events=events, fan=fan, scores=scores, draw=draw)


def reconstruct_wall(game):
    future = [[] for _ in range(4)]
    stock = Counter({tile: 4 for tile in range(34)})
    for seat in range(4):
        stock.subtract(game["hands"][seat])
    for parts in game["events"]:
        event = parts[0]
        if event["type"] == "DRAW":
            future[event["player"]].append(event["tile"])
            stock[event["tile"]] -= 1
    if min(stock.values()) < 0 or any(len(draws) > 21 for draws in future):
        raise ValueError("recorded deals/draws violate 136-tile personal-wall rules")
    remaining = list(stock.elements())
    for seat in range(4):
        while len(future[seat]) < 21:
            future[seat].append(remaining.pop())
    return [tile for seat in range(4) for tile in reversed(game["hands"][seat] + future[seat])]


def recorded_action(event, env):
    kind, tile = event["type"], event["tile"]
    names = {"PLAY": "discard", "HU": "hu", "PENG": "pong", "GANG": "meldedKong",
             "ANGANG": "concealedKong", "BUGANG": "addedKong"}
    if kind == "CHI":
        return dict(type="chow", tiles=[tile - 1, tile, tile + 1])
    if kind not in names:
        raise ValueError("unexpected decision: " + kind)
    if kind in ("HU", "PENG", "GANG"):
        expected = env.drawn_tile if env.phase == "draw" else env.pending["tile"]
        if tile != expected:
            raise ValueError("recorded response tile differs from pending tile")
    return dict(type=names[kind]) if kind == "HU" else dict(type=names[kind], tile=tile)


def sample(env, player, action, status):
    observation = env.observation(player)
    if action not in observation["legalActions"]:
        raise ValueError("recorded label is not a legal action")
    if len(observation["legalActions"]) == 1:
        return None
    return dict(player=player, action=deepcopy(action), labelStatus=status,
                observation={key: observation[key] for key in VISIBLE_FIELDS})


def replay_record(game):
    wall = reconstruct_wall(game)
    env = MahjongEnvironment(wall, game["wind"])
    rows, trace, index = [], [], 0
    while env.result is None:
        if env.phase == "draw":
            if index >= len(game["events"]):
                raise ValueError("recording ends before draw")
            event = game["events"][index][0]
            if event != dict(player=env.current, type="DRAW", tile=env.drawn_tile):
                raise ValueError("recorded draw does not match replay")
            index += 1
        if env.phase in ("draw", "discard"):
            event = game["events"][index][0]
            if event["player"] != env.current:
                raise ValueError("wrong recorded actor")
            moves = {env.current: recorded_action(event, env)}
            statuses = {env.current: "explicit"}
            index += 1
        else:
            moves = {seat: dict(type="pass") for seat in env.players_to_act}
            statuses = {}
            if index < len(game["events"]) and game["events"][index][0]["type"] != "DRAW":
                for event in game["events"][index]:
                    seat = event["player"]
                    if seat not in moves or seat in statuses:
                        raise ValueError("invalid/duplicate response actor")
                    moves[seat] = recorded_action(event, env)
                    statuses[seat] = "explicit"
                index += 1
            else:
                statuses = {seat: "inferred-pass" for seat in moves}
        for seat, status in statuses.items():
            row = sample(env, seat, moves[seat], status)
            if row is not None:
                rows.append(dict(row, step=len(trace)))
        env.step(moves)
        env.assert_invariants()
        trace.append(moves)
    if index != len(game["events"]) or env.result["scores"] != game["scores"]:
        raise ValueError("recorded events/final score differ from replay")
    if game["draw"] != (env.result["winner"] is None):
        raise ValueError("recorded termination differs from replay")
    if not game["draw"] and env.result["scoring"]["totalFan"] != game["fan"]:
        raise ValueError("recorded fan differs from replay")
    return rows, dict(wall=wall, actions=trace, roundWind=game["wind"], result=env.result)


def split_group(group, seed, validation_fraction):
    number = int(fingerprint([seed, group])[:16], 16) / 2**64
    return "validation" if number < validation_fraction else "train"


SOURCE_KINDS = ("external-recorded", "human-declared", "external-ai", "local-baseline", "test-fixture")


def export_botzone(path, directory, source_id=None, limit=1000, seed=20261104,
                   validation_fraction=0.2, skip_invalid=False, source_kind="external-recorded"):
    if limit < 1 or not 0 < validation_fraction < 1:
        raise ValueError("positive limit and validation fraction in (0,1) required")
    if source_kind not in SOURCE_KINDS:
        raise ValueError("invalid source kind")
    path, directory = Path(path), Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    source_hash = digest(path)
    source = dict(id=source_id or (COURSE_URL if source_hash in DATA_HASHES.values() else path.resolve().as_uri()),
                  kind=source_kind, sha256=source_hash, format="botzone-text-v1")
    summary = dict(accepted=0, rejected=[], duplicates=0, samples=Counter(), actions=Counter(), groups={})
    seen = set()
    seen_ids = {}
    names = ("train.jsonl", "validation.jsonl", "replays.jsonl")
    streams = {name: (directory / (name + ".partial")).open("w", encoding="utf-8") for name in names}
    try:
        for index, block in enumerate(read_botzone(path)):
            if index >= limit:
                break
            try:
                game = parse_botzone(block)
                # Source-independent content identity also groups renamed copies of a game.
                group = fingerprint({key: game[key] for key in ("wind", "hands", "events")})
                if game["gameId"] in seen_ids and seen_ids[game["gameId"]] != group:
                    raise ValueError("conflicting repeated Match id")
                if group in seen:
                    summary["duplicates"] += 1
                    continue
                rows, replay = replay_record(game)
                split = split_group(group, seed, validation_fraction)
                for row in rows:
                    record = dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                                  engineVersion=ENGINE_VERSION, observationVersion=1, source=source,
                                  gameId=game["gameId"], groupId=group, split=split, **row)
                    streams[split + ".jsonl"].write(json.dumps(record, separators=(",", ":")) + "\n")
                    summary["samples"][split] += 1
                    summary["actions"][row["action"]["type"]] += 1
                streams["replays.jsonl"].write(json.dumps(dict(gameId=game["gameId"], groupId=group,
                                                               split=split, **replay), separators=(",", ":")) + "\n")
                summary["groups"][group] = split
                summary["accepted"] += 1
                seen.add(group)
                seen_ids[game["gameId"]] = group
            except (ValueError, KeyError, IndexError, AssertionError) as error:
                if not skip_invalid:
                    raise ValueError("{}: {}".format(block[0], error)) from error
                summary["rejected"].append(dict(match=block[0], error=str(error)))
        if any(summary["samples"][split] == 0 for split in ("train", "validation")):
            raise ValueError("both train and validation need samples; use more games or a different split seed")
    finally:
        for stream in streams.values():
            stream.close()
    for name in names:
        (directory / (name + ".partial")).replace(directory / name)
    manifest = dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                    engineVersion=ENGINE_VERSION, observationVersion=1, source=source,
                    config=dict(limit=limit, seed=seed, validationFraction=validation_fraction),
                    files={name: digest(directory / name) for name in names}, **summary)
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fetch = commands.add_parser("fetch")
    fetch.add_argument("--directory", type=Path, default=Path("artifacts/mcr-data"))
    export = commands.add_parser("export")
    export.add_argument("--input", type=Path, required=True)
    export.add_argument("--out", type=Path, required=True)
    export.add_argument("--source-id")
    export.add_argument("--source-kind", choices=SOURCE_KINDS, default="external-recorded")
    export.add_argument("--limit", type=int, default=1000)
    export.add_argument("--seed", type=int, default=20261104)
    export.add_argument("--skip-invalid", action="store_true")
    args = parser.parse_args()
    try:
        result = fetch_course(args.directory) if args.command == "fetch" else export_botzone(
            args.input, args.out, args.source_id, args.limit, args.seed,
            skip_invalid=args.skip_invalid, source_kind=args.source_kind)
    except (ValueError, OSError, KeyError) as error:
        parser.exit(1, "dataset: {}\n".format(error))
    print(json.dumps({key: value for key, value in result.items() if key not in ("groups", "rejected")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
