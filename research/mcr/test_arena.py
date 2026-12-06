import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from arena import evaluate, replay_game, run_game, summarize_groups, wall_hash
from environment import make_wall
from policies import make_policy


class ArenaTests(unittest.TestCase):
    def test_complete_game_is_reproducible_and_replayable(self):
        wall = make_wall(16)
        def run():
            return run_game(wall, [make_policy("shape", seat) for seat in range(4)])
        first, second = run(), run()
        self.assertEqual(first, second)
        # JSON converts action-map integer keys to strings; saved replays still work.
        saved_actions = json.loads(json.dumps(first["actions"]))
        self.assertEqual(replay_game(wall, saved_actions), first["result"])
        with self.assertRaises(ValueError):
            replay_game(wall, saved_actions[:-1])
        with self.assertRaises(ValueError):
            replay_game(wall, saved_actions + [saved_actions[-1]])

    def test_all_24_seatings_use_same_wall_and_fresh_deterministic_agents(self):
        wall = make_wall(42)
        report = evaluate([wall], ["shape"] * 4, include_replays=True)
        group = report["groups"][0]
        self.assertEqual(len(group["games"]), 24)
        self.assertEqual(len({tuple(game["seatToAgent"]) for game in group["games"]}), 24)
        for agent in range(4):
            for seat in range(4):
                self.assertEqual(sum(game["seatToAgent"][seat] == agent for game in group["games"]), 6)
        for game in group["games"]:
            self.assertEqual(replay_game(wall, game["actions"]), game["result"])
            for seat, agent in enumerate(game["seatToAgent"]):
                self.assertEqual(game["scoresByAgent"][agent], game["result"]["scores"][seat])
        self.assertEqual(report["walls"], [wall])
        self.assertEqual(group["wallHash"], wall_hash(wall))
        self.assertEqual(report["summary"]["candidateMeanDelta"], 0)
        self.assertIsNone(report["summary"]["standardError"])

    def test_uncertainty_uses_wall_groups_not_individual_games(self):
        summary = summarize_groups([dict(candidateDelta=1), dict(candidateDelta=3), dict(candidateDelta=5)])
        self.assertEqual(summary["candidateMeanDelta"], 3)
        self.assertAlmostEqual(summary["standardError"], 2 / math.sqrt(3))
        self.assertEqual(summary["games"], 72)
        self.assertEqual(summary["uncertaintyUnit"], "wall-group")
        with self.assertRaises(ValueError):
            summarize_groups([])

    def test_invalid_rosters_and_repeated_walls_fail(self):
        wall = make_wall(42)
        for roster in (["shape"] * 3, ["unknown"] * 4):
            with self.assertRaises(ValueError):
                evaluate([wall], roster)
        with self.assertRaises(ValueError):
            evaluate([wall, wall], ["shape"] * 4)
        for walls in ([], [wall[:-1]], None):
            with self.assertRaises(ValueError):
                evaluate(walls, ["shape"] * 4)

    def test_cli_persists_walls_and_replays_and_reuses_them(self):
        with tempfile.TemporaryDirectory() as directory:
            report_path = Path(directory) / "evaluation.json"
            command = [sys.executable, str(Path(__file__).with_name("arena.py")),
                       "--groups", "1", "--seed", "42", "--policies", *(["shape"] * 4),
                       "--include-replays", "--out", str(report_path)]
            process = subprocess.run(command, capture_output=True, text=True, check=True)
            summary = json.loads(process.stdout)
            saved = json.loads(report_path.read_text())
            self.assertEqual(summary, saved["summary"])
            repeated = subprocess.run([sys.executable, str(Path(__file__).with_name("arena.py")),
                                       "--walls", str(report_path), "--out", str(report_path)],
                                      capture_output=True, text=True, check=True)
            self.assertEqual(repeated.stdout, process.stdout)
            self.assertEqual(json.loads(report_path.read_text()), saved)


if __name__ == "__main__":
    unittest.main()
