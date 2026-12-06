"""Reproducible duplicate evaluation: 24 seat permutations per fixed wall."""

import argparse
import hashlib
import itertools
import json
import math
from pathlib import Path
import statistics

from environment import ENVIRONMENT_VERSION, MahjongEnvironment, make_wall, validate_wall
from policies import is_policy_spec, make_policy, policy_provenance
from reference import ENGINE_VERSION, RULESET_ID


def wall_hash(wall):
    return hashlib.sha256(bytes(wall)).hexdigest()


def run_game(wall, policies, round_wind=0):
    if len(policies) != 4:
        raise ValueError("exactly four policies required")
    env = MahjongEnvironment(wall, round_wind)
    actions = []
    while env.result is None:
        moves = {seat: policies[seat](env.observation(seat)) for seat in env.players_to_act}
        env.step(moves)
        env.assert_invariants()
        actions.append(moves)
    return dict(result=env.result, actions=actions)


def replay_game(wall, actions, round_wind=0):
    env = MahjongEnvironment(wall, round_wind)
    for moves in actions:
        env.step({int(seat): action for seat, action in moves.items()})
        env.assert_invariants()
    if env.result is None:
        raise ValueError("incomplete replay")
    return env.result


def summarize_groups(groups):
    if not groups:
        raise ValueError("at least one wall group required")
    deltas = [group["candidateDelta"] for group in groups]
    return dict(wallGroups=len(groups), games=len(groups) * 24, gamesPerGroup=24,
                candidateMeanDelta=statistics.mean(deltas),
                standardError=statistics.stdev(deltas) / math.sqrt(len(deltas)) if len(deltas) > 1 else None,
                uncertaintyUnit="wall-group", candidateAgent=0)


def evaluate(walls, policy_names, seed=0, round_wind=0, include_replays=False):
    if not isinstance(walls, list) or not walls:
        raise ValueError("provide at least one wall group")
    for wall in walls:
        validate_wall(wall)
    if type(seed) is not int or type(round_wind) is not int or not 0 <= round_wind <= 3:
        raise ValueError("seed must be an integer and round_wind must be 0..3")
    if len(policy_names) != 4 or any(not is_policy_spec(name) for name in policy_names):
        raise ValueError("provide four known policy names")
    policy_artifacts = [policy_provenance(name) for name in policy_names]
    if len({wall_hash(wall) for wall in walls}) != len(walls):
        raise ValueError("wall groups must be distinct; repeated walls cannot estimate uncertainty")
    groups = []
    for group_index, wall in enumerate(walls):
        games = []
        for seating in itertools.permutations(range(4)):
            policies = [make_policy(policy_names[agent], seed + group_index * 4 + agent) for agent in seating]
            game = run_game(wall, policies, round_wind)
            scores = [0] * 4
            for seat, agent in enumerate(seating):
                scores[agent] = game["result"]["scores"][seat]
            item = dict(seatToAgent=list(seating), scoresByAgent=scores, result=game["result"])
            if include_replays:
                item["actions"] = game["actions"]
            games.append(item)
        candidate_sum = sum(game["scoresByAgent"][0] for game in games)
        others_sum = sum(sum(game["scoresByAgent"][1:]) for game in games)
        groups.append(dict(wallIndex=group_index, wallHash=wall_hash(wall), games=games,
                           candidateDelta=(candidate_sum - others_sum / 3) / 24))
    return dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                engine=dict(name="PyMahjongGB", version=ENGINE_VERSION),
                config=dict(policies=list(policy_names), seed=seed, roundWind=round_wind,
                            includeReplays=include_replays),
                policyArtifacts=policy_artifacts,
                walls=[list(wall) for wall in walls], groups=groups, summary=summarize_groups(groups))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--groups", type=int, default=3)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--round-wind", type=int, choices=range(4))
    parser.add_argument("--policies", nargs=4, help="random, shape, sl:<checkpoint.npz>, or ijcai:<model-directory>")
    parser.add_argument("--walls", type=Path, help="JSON with a walls array; accepts a previous arena report")
    parser.add_argument("--include-replays", action=argparse.BooleanOptionalAction, default=None)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.groups < 1:
        parser.error("--groups must be positive")
    try:
        saved = json.loads(args.walls.read_text(encoding="utf-8")) if args.walls else {}
        if not isinstance(saved, dict):
            raise ValueError("wall file must be a JSON object")
        for key, expected in (("rulesetId", RULESET_ID), ("environmentVersion", ENVIRONMENT_VERSION)):
            if key in saved and saved[key] != expected:
                raise ValueError("wall report has incompatible " + key)
        if "engine" in saved and saved["engine"] != dict(name="PyMahjongGB", version=ENGINE_VERSION):
            raise ValueError("wall report has incompatible engine version")
        config = saved.get("config", {})
        if not isinstance(config, dict):
            raise ValueError("report config must be an object")
        seed = args.seed if args.seed is not None else config.get("seed", 20261104)
        round_wind = args.round_wind if args.round_wind is not None else config.get("roundWind", 0)
        policies = args.policies or config.get("policies", ["shape", "random", "random", "random"])
        if not args.policies and "policyArtifacts" in saved:
            if saved["policyArtifacts"] != [policy_provenance(name) for name in policies]:
                raise ValueError("policy artifact changed since the saved report")
        replays = args.include_replays if args.include_replays is not None else config.get("includeReplays", False)
        walls = saved["walls"] if args.walls else [make_wall(seed + index) for index in range(args.groups)]
        report = evaluate(walls, policies, seed, round_wind, replays)
    except (ValueError, RuntimeError, KeyError, OSError) as error:
        parser.exit(1, "arena: {}\n".format(error))
    output = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if args.out:
        try:
            args.out.write_text(output, encoding="utf-8")
        except OSError as error:
            parser.exit(1, "arena: {}\n".format(error))
        print(json.dumps(report["summary"], ensure_ascii=False))
    else:
        print(output, end="")


if __name__ == "__main__":
    main()
