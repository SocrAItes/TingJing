"""Describe observed reference-seat behavior without assigning player personalities."""

from collections import Counter, defaultdict
from copy import deepcopy


STYLES = {"closed": "门清取舍", "chow": "吃牌衔接", "pong": "碰牌推进", "kong": "杠牌运用"}
CALLS = ("chow", "pong", "meldedKong", "addedKong", "concealedKong")


def game_style(replay, seat):
    calls = Counter(event["type"] for event in replay.events if event["player"] == seat and event["type"] in CALLS)
    opened = any(meld["open"] for meld in replay.melds[seat])
    cases = (["closed"] if not opened else []) + [kind for kind in ("chow", "pong") if calls[kind]]
    if any(calls[kind] for kind in CALLS if "Kong" in kind):
        cases.append("kong")
    return dict(cases=cases, opened=opened, calls={kind: calls[kind] for kind in CALLS})


def player_profiles(games, rejected):
    grouped = defaultdict(list)
    for game in games:
        grouped[game.info["referencePlayer"]].append(game)
    profiles = []
    for uid, selected in grouped.items():
        calls = Counter()
        for game in selected:
            calls.update(game.info["style"]["calls"])
        count = len(selected)
        opened = sum(game.info["style"]["opened"] for game in selected)
        profiles.append(dict(playerId=uid, name=selected[0].info["referenceName"],
                             qualification=deepcopy(selected[0].info["qualification"]), games=count,
                             sessions=len({g.source["record"]["belongs"] for g in selected}),
                             manualDecisions=sum(len(g.decisions) for g in selected),
                             openRounds=opened, closedRounds=count - opened, openRate=opened / count,
                             calls=dict(calls), chagaRounds=sum(bool(g.info["chagaOpponents"]) for g in selected),
                             rejectedRounds=sum(row["playerId"] == uid for row in rejected),
                             caveat="仅描述所选场次中通过校验的样本；副露率不代表进攻／防守水平，也不作为固定人格或正确答案。打法标签来自原谱整局回顾，不在答题前泄露本局后续。"))
    return profiles
