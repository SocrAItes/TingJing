from contextlib import redirect_stdout
from copy import deepcopy
import io
import json
from pathlib import Path
import tempfile
import unittest
import subprocess
import sys

from dataset import (VISIBLE_FIELDS, digest, export_botzone, parse_botzone, read_botzone,
                     replay_record, sample, split_group)
from environment import MahjongEnvironment, make_wall
from reference import tile_code
from test_differential import fixed_wall, ORPHANS

try:
    import numpy as np
except ImportError:
    np = None


def text_game(wall, match_id, wind, winner, tile, discard=False):
    initial = []
    for seat in range(4):
        initial.append(list(reversed(wall[seat * 34 + 21:(seat + 1) * 34])))
    lines = ["Match " + match_id, "Wind " + str(wind)]
    lines += ["Player {} Deal {}".format(seat, " ".join(map(tile_code, initial[seat]))) for seat in range(4)]
    lines.append("Player 0 Draw " + tile_code(wall[20]))
    if discard:
        lines.append("Player 0 Play " + tile_code(tile))
        lines.append("Player 1 Hu {} Ignore Player 2 HU {}".format(tile_code(tile), tile_code(tile)))
        lines += ["Fan 88 fixture", "Score -96 112 -8 -8"]
    else:
        lines += ["Player 0 Hu " + tile_code(tile), "Fan 89 fixture", "Score 291 -97 -97 -97"]
    return "\n".join(lines) + "\n\n"


def training_fixture(path):
    games = []
    for wind in range(4):
        for tile in ORPHANS:
            wall = fixed_wall({0: ORPHANS}, {0: [tile]})
            games.append(text_game(wall, "fixture-{}-{}".format(wind, tile), wind, 0, tile))
    path.write_text("".join(games))


class RecordedDataTests(unittest.TestCase):
    def test_full_record_replay_verifies_fan_and_settlement(self):
        wall = fixed_wall({0: ORPHANS}, {0: [0]})
        block = text_game(wall, "fixture", 0, 0, 0).strip().splitlines()
        game = parse_botzone(block)
        rows, replay = replay_record(game)
        self.assertEqual(replay["result"]["scores"], [291, -97, -97, -97])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["action"], dict(type="hu"))
        game["fan"] = 88
        with self.assertRaises(ValueError):
            replay_record(game)

    def test_ignored_hu_is_a_label_but_unmentioned_response_is_not(self):
        wait = [tile for tile in ORPHANS if tile != 27] + [0]
        wall = fixed_wall({0: [27], 1: wait, 2: wait,
                           3: [27, 27, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13]}, {0: [1]})
        game = parse_botzone(text_game(wall, "ignored", 0, 1, 27, True).strip().splitlines())
        rows, replay = replay_record(game)
        self.assertEqual(replay["result"]["winner"], 1)
        self.assertEqual({row["player"] for row in rows if row["step"] == 1}, {1, 2})

    def test_export_has_disjoint_groups_and_deduplicates_copied_games(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "games.txt"
            training_fixture(source)
            original = source.read_text()
            source.write_text(original + original.split("Match fixture-0-8")[0].replace("fixture-0-0", "copied"))
            manifest = export_botzone(source, root / "data", source_kind="test-fixture")
            self.assertEqual(manifest["accepted"], 52)
            self.assertEqual(manifest["duplicates"], 1)
            self.assertEqual(manifest["source"]["kind"], "test-fixture")
            self.assertNotIn("github", manifest["source"]["id"])
            train_rows = [json.loads(line) for line in (root / "data/train.jsonl").read_text().splitlines()]
            val_rows = [json.loads(line) for line in (root / "data/validation.jsonl").read_text().splitlines()]
            self.assertFalse({row["groupId"] for row in train_rows} & {row["groupId"] for row in val_rows})
            for row in train_rows + val_rows:
                self.assertEqual(set(row["observation"]), set(VISIBLE_FIELDS))
                self.assertGreater(len(row["observation"]["legalActions"]), 1)
                self.assertIn(row["action"], row["observation"]["legalActions"])
            self.assertEqual(manifest["files"]["train.jsonl"], digest(root / "data/train.jsonl"))

    def test_bad_score_is_rejected_or_explicitly_quarantined(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "games.txt"
            training_fixture(source)
            original = source.read_text()
            source.write_text(original.replace("Score 291 -97 -97 -97", "Score 290 -97 -97 -97", 1))
            with self.assertRaises(ValueError):
                export_botzone(source, root / "strict", source_kind="test-fixture")
            self.assertFalse((root / "strict/manifest.json").exists())
            result = export_botzone(source, root / "quarantine", skip_invalid=True, source_kind="test-fixture")
            self.assertEqual(len(result["rejected"]), 1)
            self.assertEqual(result["accepted"], 51)

    def test_split_is_stable_and_forced_moves_are_not_training_rows(self):
        self.assertEqual(split_group("same-game", 7, 0.2), split_group("same-game", 7, 0.2))
        env = MahjongEnvironment(make_wall(12))
        action = next(action for action in env.legal_actions(0) if action["type"] == "discard")
        env.step({0: action})
        forced = next(seat for seat in env.players_to_act if len(env.legal_actions(seat)) == 1)
        self.assertIsNone(sample(env, forced, dict(type="pass"), "inferred-pass"))


@unittest.skipIf(np is None, "install research/mcr/requirements-learning.txt for SL tests")
class SupervisedBaselineTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.source = self.root / "games.txt"
        training_fixture(self.source)
        export_botzone(self.source, self.root / "data", source_kind="test-fixture")

    def tearDown(self):
        self.temporary.cleanup()

    def fit(self, filename="model.npz"):
        from supervised import train
        with redirect_stdout(io.StringIO()):
            report = train(self.root / "data", self.root / filename, epochs=4)
        return report

    def test_training_improves_ce_and_roundtrips_deterministically(self):
        from supervised import load_model, load_policy
        first = self.fit()
        second = self.fit("repeated.npz")
        one, _ = load_model(self.root / "model.npz")
        two, _ = load_model(self.root / "repeated.npz")
        np.testing.assert_array_equal(one, two)
        self.assertEqual(first["validation"], second["validation"])
        self.assertGreater(first["validation"]["accuracy"], first["validation"]["uniformLegalAccuracy"])
        self.assertLess(first["validation"]["crossEntropy"], 2.0)
        env = MahjongEnvironment(make_wall(99))
        choice = load_policy(self.root / "model.npz")(env.observation(0))
        self.assertIn(choice, env.legal_actions(0))

    def test_features_ignore_future_information_and_labels(self):
        from supervised import action_features, FEATURE_SIZE
        env = MahjongEnvironment(make_wall(99))
        observation = env.observation(0)
        before = action_features(observation)
        altered = deepcopy(observation)
        altered.update(wall=list(range(34)), opponentHands=[[4] * 34] * 3, finalScore=99999, label=dict(type="hu"))
        np.testing.assert_array_equal(before, action_features(altered))
        self.assertEqual(before.shape[1], FEATURE_SIZE)

    def test_checksum_tampering_and_incompatible_models_fail(self):
        from supervised import load_model, train
        self.fit()
        weights, metadata = load_model(self.root / "model.npz")
        metadata["featureVersion"] = 999
        np.savez(self.root / "bad.npz", weights=weights, metadata=np.asarray(json.dumps(metadata)))
        with self.assertRaises(ValueError):
            load_model(self.root / "bad.npz")
        with (self.root / "data/train.jsonl").open("a") as output:
            output.write("{}\n")
        with self.assertRaises(ValueError):
            train(self.root / "data", self.root / "unused.npz", epochs=1)

    def test_model_enters_duplicate_arena_with_artifact_identity(self):
        from arena import evaluate
        from policies import policy_provenance
        self.fit()
        spec = "sl:" + str(self.root / "model.npz")
        report = evaluate([make_wall(999)], [spec, "shape", "shape", "shape"], include_replays=True)
        self.assertEqual(report["summary"]["games"], 24)
        self.assertEqual(report["policyArtifacts"][0], policy_provenance(spec))
        for game in report["groups"][0]["games"]:
            self.assertEqual(sum(game["scoresByAgent"]), 0)
        saved_report = self.root / "arena.json"
        saved_report.write_text(json.dumps(report))
        from supervised import load_model
        weights, metadata = load_model(self.root / "model.npz")
        weights[0] += 1
        np.savez(self.root / "model.npz", weights=weights, metadata=np.asarray(json.dumps(metadata)))
        process = subprocess.run([sys.executable, str(Path(__file__).with_name("arena.py")),
                                  "--walls", str(saved_report), "--out", str(self.root / "changed.json")],
                                 capture_output=True, text=True, check=False)
        self.assertEqual(process.returncode, 1)
        self.assertIn("policy artifact changed", process.stderr)

    def test_cross_split_group_tampering_is_rejected_even_with_new_file_hash(self):
        from supervised import train
        manifest_path = self.root / "data/manifest.json"
        manifest = json.loads(manifest_path.read_text())
        train_row = json.loads((self.root / "data/train.jsonl").read_text().splitlines()[0])
        validation_path = self.root / "data/validation.jsonl"
        rows = validation_path.read_text().splitlines()
        row = json.loads(rows[0])
        row["groupId"] = train_row["groupId"]
        rows[0] = json.dumps(row)
        validation_path.write_text("\n".join(rows) + "\n")
        manifest["files"]["validation.jsonl"] = digest(validation_path)
        manifest_path.write_text(json.dumps(manifest))
        with self.assertRaises(ValueError):
            train(self.root / "data", self.root / "leaked.npz", epochs=1)


if __name__ == "__main__":
    unittest.main()
