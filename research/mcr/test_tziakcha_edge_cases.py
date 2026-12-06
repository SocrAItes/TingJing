from copy import deepcopy
import json
from pathlib import Path
import unittest

from human_library import HumanGame
from reference import RULESET_ID, score_hand
from tziakcha_replay import TziakchaReplay


FIXTURE = Path(__file__).parent / "fixtures/tziakcha_edge_cases.json"
EXPECTED = {"B9Pkegn7": ("DISCARD_WIN", 15), "P6mV8P08": ("DISCARD_WIN", 29),
            "Xu3sX436": ("DISCARD_WIN", 12), "T3kcn1hC": ("SELF_DRAW", 8),
            "m0wznQ7y": ("EXHAUSTIVE_DRAW", None), "RvdpmWXc": ("EXHAUSTIVE_DRAW", None),
            "MbUCZLHz": ("EXHAUSTIVE_DRAW", None), "1A5RsxtC": ("EXHAUSTIVE_DRAW", None)}


def score_request(game, index):
    player = game.frames[index]["actor"]
    obs = game.observation(index, player)
    hand = obs["concealedHand"][:]
    hand[obs["pending"]["tile"]] += 1
    return score_hand(dict(schemaVersion=1, rulesetId=RULESET_ID, concealedHand=hand,
                           winningTile=obs["pending"]["tile"], selfMelds=obs["melds"][player],
                           context=dict(winBy="discard", seatWind=player, roundWind=obs["roundWind"],
                                        flowerCount=obs["flowerCounts"][player], is4thTile=False,
                                        isAboutKong=False, isWallLast=False)))


class EdgeCaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.records = {r["id"]: r for r in json.loads(FIXTURE.read_text())}
        cls.games = {key: TziakchaReplay(record) for key, record in cls.records.items()}

    def test_all_eight_preserve_original_records_scores_and_terminal_hands(self):
        self.assertEqual(set(self.games), set(EXPECTED))
        for rid, game in self.games.items():
            with self.subTest(record=rid):
                original = json.loads(FIXTURE.read_text())
                self.assertEqual(game.record, next(r for r in original if r["id"] == rid))
                reason, fan = EXPECTED[rid]
                self.assertEqual(game.result["reason"], reason)
                self.assertEqual(game.result["scores"], game.record["step"]["s"])
                self.assertEqual(game.frames[-1]["phase"], "finished")
                self.assertEqual(sum(game.result["scores"]), 0)
                for decision in game.decisions:
                    obs = game.observation(decision["frame"], decision["player"])
                    self.assertEqual(obs["concealedFlowers"], [])
                    self.assertIn(decision["action"], obs["legalActions"])
                if fan is None:
                    self.assertEqual(len(game.used), 144)
                    self.assertIsNone(game.result["winner"])
                    self.assertIsNone(game.result["scoring"])
                else:
                    self.assertTrue(game.result["scoring"]["isLegalWin"])
                    self.assertEqual(game.result["scoring"]["totalFan"], fan)

    def test_zero_fan_rows_are_unsettled_requests_not_false_win_judgments(self):
        game = self.games["B9Pkegn7"]
        index = next(i for i, f in enumerate(game.frames) if f["action"] and f["action"]["type"] == "huAttempt")
        self.assertEqual(game.frames[index]["actor"], 0)
        self.assertIsNone(game.frames[index]["result"])
        self.assertEqual(score_request(game, index)["totalFan"], 14)
        self.assertTrue(score_request(game, index)["isLegalWin"])
        self.assertEqual(game.result["winner"], 2)
        request = next(e for e in game.events if e["type"] == "huAttempt")
        self.assertEqual(request, dict(type="huAttempt", player=0, reportedFan=0, status="unsettled"))
        self.assertEqual(self.games["P6mV8P08"].result["winner"], 3)
        self.assertTrue(any(e["type"] == "huAttempt" for e in self.games["P6mV8P08"].events))

    def test_seven_qualifying_fan_plus_flower_does_not_end_the_game(self):
        game = self.games["Xu3sX436"]
        index = next(i for i, f in enumerate(game.frames) if f["action"] and f["action"]["type"] == "huAttempt")
        score = score_request(game, index)
        self.assertEqual((score["qualifyingFan"], score["totalFan"], score["isLegalWin"]), (7, 8, False))
        request = next(e for e in game.events if e["type"] == "huAttempt")
        self.assertEqual((request["player"], request["reportedFan"], request["status"]), (2, 7, "below-minimum"))
        self.assertEqual(game.result["winner"], 1)
        for obs in [game.observation(index + 1, seat) for seat in range(4)]:
            event = next(e for e in obs["events"] if e["type"] == "huAttempt")
            self.assertNotIn("patterns", event)
            self.assertNotIn("hand", event)

    def test_last_stack_crossing_is_physical_and_draws_cannot_be_truncated(self):
        for rid in ("m0wznQ7y", "RvdpmWXc"):
            self.assertTrue(self.games[rid].notes)
            record = deepcopy(self.records[rid])
            last_draw = next(a for a in reversed(record["step"]["a"]) if a[0] & 15 in (1, 7))
            last_draw[1] ^= 1
            with self.assertRaises(ValueError):
                TziakchaReplay(record)
        for rid in ("MbUCZLHz", "1A5RsxtC"):
            record = deepcopy(self.records[rid]); record["step"]["a"].pop()
            with self.assertRaisesRegex(ValueError, "终局"):
                TziakchaReplay(record)
            record = deepcopy(self.records[rid]); record["step"]["s"][0] = 1
            with self.assertRaises(ValueError):
                TziakchaReplay(record)

    def test_unreplaced_flowers_are_private_and_excluded_from_short_hand_training(self):
        game = self.games["T3kcn1hC"]
        index = next(i for i, f in enumerate(game.frames) if f["actor"] == 1 and any(t >= 136 for t in f["hands"][1]))
        obs = game.observation(index, 1)
        self.assertEqual(obs["concealedFlowers"], [6])
        self.assertEqual(obs["drawnFlower"], 6)
        self.assertEqual(sum(obs["concealedHand"]) + len(obs["concealedFlowers"]), 14)
        self.assertEqual(obs["legalActions"], [])
        self.assertEqual(game.observation(index, 0)["concealedFlowers"], [])
        self.assertFalse(any(d["frame"] == index for d in game.decisions))
        self.assertTrue(any(d["frame"] == index for d in game.excluded_decisions))
        source = dict(record=game.record, referenceSeat=1, sha256="test-fixture", originalUrl="https://example.test/record",
                      archiveUrl="https://example.test/archive", qualification=dict(name="辅辅", playerId="fixture"))
        adapter = HumanGame(source, game)
        view = adapter.frame(index, 1)
        self.assertIsNone(view["coaching"])
        self.assertIsNone(view["suggestion"])
        self.assertTrue(view["coachingUnavailableReason"])
        self.assertEqual(adapter.info["excludedFlowerDecisions"], 1)
        for rid in ("m0wznQ7y", "RvdpmWXc", "MbUCZLHz", "1A5RsxtC"):
            source["record"] = self.records[rid]
            adapter = HumanGame(source, self.games[rid])
            final = adapter.frame(len(self.games[rid].frames) - 1, 1)
            self.assertIsNotNone(final["reveal"])
            self.assertEqual(final["observation"]["concealedHand"], final["reveal"]["hands"][1])


if __name__ == "__main__":
    unittest.main()
