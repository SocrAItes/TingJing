from copy import deepcopy
import random
import unittest

from coach import explain, hand_observation
from efficiency import analyze, shape
from reference import RULESET_ID, score_hand


def counts(tiles):
    return [tiles.count(tile) for tile in range(34)]


def observation(tiles, melds=None):
    return dict(player=0, seatWind=0, roundWind=0, concealedHand=counts(tiles),
                melds=[melds or [], [], [], []], discards=[[], [], [], []], legalActions=[])


class EfficiencyTests(unittest.TestCase):
    def test_all_five_mcr_forms_and_quad_counts_as_two_pairs(self):
        cases = [
            ([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27], 0, 27),
            ([0] * 4 + [9, 9, 10, 10, 18, 18, 27, 27, 31], 1, 31),
            ([0, 8, 9, 17, 18, 26] + list(range(27, 34)), 2, 33),
            ([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 28, 29, 30], 3, 31),
            ([0, 3, 6, 10, 13, 16, 20, 23, 26, 27, 27, 27, 33], 4, 33),
        ]
        for tiles, family, wait in cases:
            with self.subTest(family=family):
                distance, forms, useful = shape(tuple(counts(tiles)))
                self.assertEqual(distance, 0)
                self.assertIn(family, forms)
                self.assertIn(wait, useful)
                checked = analyze(observation(tiles))["standing"]
                self.assertTrue(next(item for item in checked["waits"] if item["tile"] == wait)["selfDraw"]["isWinning"])

    def test_open_hand_and_concealed_kong_use_fixed_melds(self):
        knitted = [0, 3, 6, 10, 13, 16, 20, 23, 26, 27]
        meld = dict(type="pong", tiles=[1] * 3, fromPlayer="left", open=True)
        result = analyze(observation(knitted, [meld]))["standing"]
        self.assertEqual(result["shanten"], 0)
        self.assertIn("组合龙", result["forms"])
        self.assertEqual(result["waits"][0]["tile"], 27)
        closed = dict(type="kong", tiles=[1] * 4, kongType="concealed", open=False)
        result = analyze(observation(knitted, [closed]))["standing"]
        self.assertTrue(result["waits"][0]["selfDraw"]["legal"])
        self.assertEqual(analyze(observation(knitted, [closed]))["unseenCounts"][1], 0)

    def test_eight_fan_boundary_and_self_draw_are_separate_from_ron(self):
        def chow(start):
            return dict(type="chow", tiles=list(range(start, start + 3)), fromPlayer="left", claimedTile=start)
        for last, fan, legal in ((23, 7, False), (21, 8, True)):
            obs = observation([31], [chow(i) for i in (0, 6, 12, last)])
            result = analyze(obs)["standing"]
            self.assertEqual(result["shanten"], 0)
            ron = result["waits"][0]["discard"]
            self.assertEqual((ron["fan"], ron["legal"], ron["missing"]), (fan, legal, max(0, 8 - fan)))
        obs = observation([1, 2, 3, 5, 7, 15, 16, 17, 5, 6, 7, 11, 11])
        wait = next(item for item in analyze(obs)["standing"]["waits"] if item["tile"] == 6)
        self.assertEqual((wait["selfDraw"]["fan"], wait["discard"]["fan"]), (9, 7))
        self.assertTrue(wait["selfDraw"]["legal"])
        self.assertFalse(wait["discard"]["legal"])

    def test_visible_fourth_tile_can_cross_eight_fan_threshold(self):
        obs = observation([1, 2, 3, 5, 7, 15, 16, 17, 5, 6, 7, 11, 11])
        obs["discards"][1] = [6, 6, 6]
        # Here all four copies are already known (one in our hand). It is a dead wait.
        data = analyze(obs)["standing"]
        self.assertEqual(next(item for item in data["waits"] if item["tile"] == 6)["unseen"], 0)
        obs = observation([18, 19, 20, 3, 4, 19, 20, 21, 1, 2, 3, 23, 23])
        normal = next(item for item in analyze(obs)["standing"]["waits"] if item["tile"] == 5)
        self.assertEqual(normal["discard"]["fan"], 6)
        obs["discards"][1] = [5, 5, 5]
        wait = next(item for item in analyze(obs)["standing"]["waits"] if item["tile"] == 5)
        self.assertEqual(wait["discard"]["fan"], 10)
        self.assertTrue(wait["discard"]["legal"])
        self.assertEqual(wait["unseen"], 1)

    def test_unseen_counts_do_not_reintroduce_our_discard_or_hidden_tiles(self):
        tiles = [0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 27]
        obs = hand_observation(tiles, 13)
        obs["discards"][1] = [27, 27]
        result = analyze(obs)
        after = next(item for item in result["discards"] if item["action"]["tile"] == 27)
        self.assertEqual(result["unseenCounts"][27], 0)
        dead = next(item for item in after["improvingTiles"] if item["tile"] == 27)
        self.assertEqual(dead["unseen"], 0)
        self.assertEqual(after["effectiveCount"], 0)
        self.assertEqual(after["effectiveTypes"], 0)
        hidden = deepcopy(obs)
        hidden["melds"][2] = [dict(type="kong", kongType="concealed", tiles=[27] * 4)]
        hidden.update(hands=[[4] * 34] * 4, wall=[27] * 100, result={"winner": 3})
        self.assertEqual(analyze(hidden), result)
        # Cached dictionaries must not leak mutations into later requests.
        result["unseenCounts"][27] = 99
        self.assertEqual(analyze(obs)["unseenCounts"][27], 0)

    def test_waits_agree_with_scoring_for_every_tile_including_suit_mapping(self):
        rng = random.Random(20261105)
        for _ in range(30):
            # Valid regular winning shapes, then remove a tile to get a ready hand.
            tiles = []
            for _ in range(4):
                start = rng.randrange(3) * 9 + rng.randrange(7)
                tiles.extend(range(start, start + 3))
            pair = rng.randrange(34); tiles += [pair, pair]
            if max(counts(tiles)) > 4:
                continue
            tiles.pop(rng.randrange(14))
            hand = counts(tiles)
            distance, _, useful = shape(tuple(hand))
            self.assertEqual(distance, 0)
            for tile in range(34):
                if hand[tile] == 4:
                    continue
                complete = hand.copy(); complete[tile] += 1
                scored = score_hand(dict(schemaVersion=1, rulesetId=RULESET_ID, concealedHand=complete,
                                         selfMelds=[], winningTile=tile,
                                         context=dict(winBy="selfDraw", seatWind=0, roundWind=0,
                                                      flowerCount=0, is4thTile=False, isAboutKong=False, isWallLast=False)))
                self.assertTrue(scored["ok"])
                self.assertEqual(tile in useful, scored["isWinning"], (hand, tile))

    def test_non_ready_effective_tiles_really_reduce_shanten_after_best_discard(self):
        rng = random.Random(77)
        for _ in range(3):
            hand = counts(rng.sample(list(range(34)) * 4, 13))
            distance, _, useful = shape(tuple(hand))
            self.assertGreater(distance, 0)
            for draw in range(34):
                if hand[draw] == 4:
                    continue
                after_draw = hand.copy(); after_draw[draw] += 1
                distances = []
                for discard, count in enumerate(after_draw):
                    if count:
                        after = after_draw.copy(); after[discard] -= 1
                        distances.append(shape(tuple(after))[0])
                self.assertEqual(draw in useful, min(distances) < distance, (hand, draw))

    def test_invalid_counts_and_fixed_melds_are_rejected_before_native_call(self):
        for hand, fixed in (([0] * 34, 0), ([4] * 34, 0), ([True] + [0] * 33, 0), ([0] * 34, True)):
            with self.assertRaises(ValueError):
                shape(tuple(hand), fixed)

    def test_explanation_compares_actual_discard_without_fabricating_probabilities(self):
        obs = hand_observation([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 33], 13)
        suggested, actual = dict(type="discard", tile=33), dict(type="discard", tile=0)
        explanation = explain(obs, suggested, actual=actual)
        self.assertEqual(explanation["referenceEfficiency"]["shanten"], 0)
        self.assertEqual(explanation["comparison"]["efficiency"]["action"], actual)
        self.assertEqual(explanation["candidates"], [])
        self.assertEqual(len(explanation["efficiency"]["discards"]), len(obs["legalActions"]))


if __name__ == "__main__":
    unittest.main()
