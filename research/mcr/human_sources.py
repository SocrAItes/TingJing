"""Fetch/verify a small pinned public corpus and its separate qualification evidence."""

import argparse
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import urllib.request


SPEC_PATH = Path(__file__).with_suffix(".json")
DEFAULT_DIRECTORY = Path(__file__).resolve().parents[2] / "artifacts/mcr-human-source"


def verify_files(directory, spec, fetch=False):
    for name, source in spec["files"].items():
        path = directory / name
        if not path.exists() and fetch:
            with urllib.request.urlopen(source["url"], timeout=30) as response:
                # API and raw GitHub text are normalized identically, with one final LF.
                data = response.read(4 * 1024 * 1024 + 1)
            if len(data) > 4 * 1024 * 1024:
                raise ValueError("公开牌谱文件超过预期大小。")
            data = (data.decode("utf-8").replace("\r\n", "\n").rstrip() + "\n").encode()
            if hashlib.sha256(data).hexdigest() != source["sha256"]:
                raise ValueError("下载的公开牌谱校验失败：" + name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError("高手牌谱来源缺失或校验失败：" + name + "；请运行 human_sources.py --fetch。")


def qualification(directory, spec, selected, teams, ranks):
    player = json.loads((directory / selected["profileFile"]).read_text())
    name, uid = selected["name"], selected["playerId"]
    roster = [team for team in teams if name in [team["captain"]] + team["members"]]
    rank = ranks[uid]
    if (len(roster) != 1 or player["player_id"] != uid or player["name"] != name
            or not player["alias_history"] or any(alias["name"] != name for alias in player["alias_history"])
            or rank["Player Name"] != name or float(rank["Value"]) < spec["minimumElo"]
            or float(rank["Value"]) != player["current_elo"] or int(rank["Rounds"]) < spec["minimumRounds"]
            or name.upper().startswith("CHAGA")):
        raise ValueError("高分参赛者的账号、成绩或名册证据不一致：" + name)
    archive = "https://github.com/tziakcha-stats/tziakcha_records/blob/" + spec["recordRevision"]
    return dict(kind="public-roster-handle-match", playerId=uid, name=name,
                label="高分参赛者 · 名册同名核验", elo=float(rank["Value"]), rank=int(rank["Rank"]), rounds=int(rank["Rounds"]),
                ratingAsOf=datetime.fromtimestamp(player["last_elo_ts"] / 1000, timezone(timedelta(hours=8))).isoformat(),
                lastRatedAt=datetime.fromtimestamp(player["last_elo_ts"] / 1000, timezone(timedelta(hours=8))).isoformat(),
                team=roster[0]["name"], role="队长" if roster[0]["captain"] == name else "队员",
                rosterUrl="https://github.com/tziakcha-stats/tziakcha-mahjong-league-content/blob/" + spec["qualificationRevision"] + "/events/sdu-mcr-team-semifinal/teams.json",
                rankUrl=archive + "/rank/current_elo.csv", profileUrl=archive + "/player/" + uid + ".json",
                caveat="账号依据公开赛事名册与稳定昵称交叉核验，未作实名或逐手人工操作认证；资格仅覆盖参考选手，不涵盖其他三家。Elo为归档快照，不是当前排名或职业头衔。所选牌谱不是该SDU赛事本身。")


def prepare(directory=DEFAULT_DIRECTORY, fetch=False):
    directory = Path(directory)
    spec = json.loads(SPEC_PATH.read_text())
    verify_files(directory, spec, fetch)
    teams = json.loads((directory / "teams.json").read_text())
    with (directory / "rank.csv").open() as stream:
        ranks = {row["Player ID"]: row for row in csv.DictReader(stream)}
    evidence = {player["playerId"]: qualification(directory, spec, player, teams, ranks) for player in spec["players"]}
    records = []
    seen = set()
    for selection in spec["selections"]:
        sessions = json.loads((directory / selection["indexFile"]).read_text())
        session = next(s for s in sessions if s["session_id"] == selection["sessionId"])
        reference = evidence[selection["playerId"]]
        profile = next(p for p in spec["players"] if p["playerId"] == reference["playerId"])
        if session["session_id"] not in json.loads((directory / profile["profileFile"]).read_text())["processed_sessions"]:
            raise ValueError("场次不在参考账号的公开历史中。")
        for record_id in session["records"]:
            if record_id in seen:
                raise ValueError("来源场次重复收录同一牌谱；不能覆盖原参考席位。")
            seen.add(record_id)
            source = spec["files"]["records/" + record_id + ".json"]
            record = json.loads((directory / ("records/" + record_id + ".json")).read_text())
            selected = [i for i, p in enumerate(record["step"]["p"]) if p["i"] == reference["playerId"] and p["n"] == reference["name"]]
            if record["id"] != record_id or record["belongs"] != session["session_id"] or len(selected) != 1:
                raise ValueError("原始牌谱的场次、编号或参考席位不一致。")
            records.append(dict(record=record, referenceSeat=selected[0], qualification=reference,
                                archiveUrl=source["url"].replace("raw.githubusercontent.com", "github.com").replace("/" + spec["recordRevision"] + "/", "/blob/" + spec["recordRevision"] + "/"),
                                originalUrl="https://tziakcha.net/record/" + record_id, sha256=source["sha256"]))
    return records


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=DEFAULT_DIRECTORY)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    print(json.dumps(dict(verifiedRecords=len(prepare(args.directory, args.fetch))), ensure_ascii=False))
