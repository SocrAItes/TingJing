from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from human_sources import DEFAULT_DIRECTORY, prepare
from tziakcha_replay import TziakchaReplay, tile_id


FIXTURE = Path(__file__).parent / "fixtures/tziakcha_m2xcgq2s.json"


class TziakchaTests(unittest.TestCase):
    def setUp(self):
        self.record = json.loads(FIXTURE.read_text())

    def test_full_physical_wall_flowers_hands_scoring_and_private_views(self):
        game = TziakchaReplay(self.record)
        self.assertEqual(len(game.frames), 37)
        self.assertEqual(game.result["scoring"]["totalFan"], 10)
        self.assertEqual(game.result["scores"], self.record["step"]["s"])
        self.assertEqual(tile_id(36), 18)
        self.assertEqual(tile_id(72), 9)
        for index, frame in enumerate(game.frames):
            for seat in range(4):
                obs = game.observation(index, seat)
                for field in ("wall", "w", "hands", "script", "futureActions"):
                    self.assertNotIn(field, obs)
                for event in obs["events"]:
                    if event["type"] == "draw" and event["player"] != seat:
                        self.assertNotIn("tile", event)
                for player, group in enumerate(obs["melds"]):
                    for meld in group:
                        self.assertNotIn("physical", meld)
                        if player != seat and meld.get("kongType") == "concealed":
                            self.assertIsNone(meld["tiles"])
                self.assertEqual(obs["result"] is not None, index == len(game.frames) - 1)
        self.assertTrue(any(any(frame["flowers"]) for frame in game.frames))
        for decision in game.decisions:
            obs = game.observation(decision["frame"], decision["player"])
            self.assertIn(decision["action"], obs["legalActions"])

    def test_mutated_wall_draw_win_hand_fan_and_score_are_rejected(self):
        mutants = []
        wall = deepcopy(self.record); wall["step"]["w"] = "00" * 144; mutants.append(wall)
        draw = deepcopy(self.record)
        row = next(a for a in draw["step"]["a"] if a[0] & 15 == 7)
        row[1] = (row[1] & ~255) | ((row[1] + 1) & 255); mutants.append(draw)
        fan = deepcopy(self.record); next(a for a in fan["step"]["a"] if a[0] & 15 == 6)[1] += 2; mutants.append(fan)
        hand = deepcopy(self.record); hand["step"]["y"][1]["h"]["s"][0] = 120; mutants.append(hand)
        score = deepcopy(self.record); score["step"]["s"][0] += 1; mutants.append(score)
        for record in mutants:
            with self.subTest(mutant=mutants.index(record)), self.assertRaises(ValueError):
                TziakchaReplay(record)

    @unittest.skipUnless(DEFAULT_DIRECTORY.exists(), "install the pinned human-record source corpus")
    def test_pinned_corpus_has_separate_qualification_and_validates_all_records(self):
        sources = prepare()
        self.assertEqual(len(sources), 128)
        qualification = sources[0]["qualification"]
        self.assertEqual((qualification["name"], qualification["elo"], qualification["rank"]), ("alaya23", 2631, 12))
        self.assertEqual(qualification["kind"], "public-roster-handle-match")
        accepted, rejected = 0, []
        for source in sources:
            try:
                TziakchaReplay(source["record"]); accepted += 1
            except ValueError as error:
                rejected.append((source["record"]["id"], str(error)))
        self.assertEqual(accepted, 128)
        self.assertEqual(rejected, [])

    def test_source_missing_or_tampered_does_not_silently_claim_expert_provenance(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(ValueError):
                prepare(temp)
            path = Path(temp) / "player-alaya23.json"; path.write_text('{}\n')
            with self.assertRaises(ValueError):
                prepare(temp)


if __name__ == "__main__":
    unittest.main()
