from collections import Counter
import os
import random
import unittest

from differential import CppOracle, Difference, DifferentialGame
from environment import make_wall


ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]


def fixed_wall(hands, draws=None):
    """A legal complete wall with controlled initial hands and early draws."""
    hands = {seat: list(hands.get(seat, [])) for seat in range(4)}
    draws = {seat: list((draws or {}).get(seat, [])) for seat in range(4)}
    stock = Counter({tile: 4 for tile in range(34)})
    for seat in range(4):
        stock.subtract(hands[seat] + draws[seat])
    assert min(stock.values()) >= 0
    pool = list(stock.elements())
    random.Random(120).shuffle(pool)
    for seat in range(4):
        while len(hands[seat]) < 13:
            hands[seat].append(pool.pop())
        while len(draws[seat]) < 21:
            draws[seat].append(pool.pop())
    assert not pool
    return [tile for seat in range(4) for tile in reversed(hands[seat] + draws[seat])]


@unittest.skipUnless(os.environ.get("TINGJING_MCR_ORACLE"), "set TINGJING_MCR_ORACLE for official C++ differential tests")
class OfficialDifferentialTests(unittest.TestCase):
    def setUp(self):
        self.oracle = CppOracle(os.environ["TINGJING_MCR_ORACLE"])

    def tearDown(self):
        self.oracle.close()

    def run_case(self, wall, choose):
        game = DifferentialGame(self.oracle, wall)
        while game.env.result is None:
            game.step({seat: choose(game.env.observation(seat)) for seat in game.env.players_to_act})
        self.assertGreater(game.checks, 1)
        return game

    def test_immediate_self_draw_and_multiple_discard_hu(self):
        wall = fixed_wall({0: ORPHANS}, {0: [0]})
        game = DifferentialGame(self.oracle, wall)
        game.step({0: dict(type="hu")})
        self.assertEqual(game.env.result["reason"], "SELF_DRAW")
        wait = [tile for tile in ORPHANS if tile != 27] + [0]
        wall = fixed_wall({0: [27], 1: wait, 2: wait}, {0: [1]})
        game = DifferentialGame(self.oracle, wall)
        game.step({0: dict(type="discard", tile=27)})
        game.step({1: dict(type="hu"), 2: dict(type="hu"), 3: dict(type="pass")})
        self.assertEqual(game.env.result["winner"], 1)

    def test_all_round_winds_change_scoring_consistently(self):
        wall = fixed_wall({0: [0, 1, 2, 6, 7, 8, 12, 13, 14, 27, 27, 27, 31]}, {0: [31]})
        totals = []
        for wind in range(4):
            with self.subTest(round_wind=wind):
                game = DifferentialGame(self.oracle, wall, round_wind=wind)
                game.step({0: dict(type="hu")})
                totals.append(game.env.result["scoring"]["totalFan"])
        # Single Wait is still counted with Fully Concealed Hand.
        self.assertEqual(totals, [11, 9, 9, 9])

    def test_concealed_kong_and_exhaustive_draw(self):
        wall = fixed_wall({0: [27] * 4 + [0, 1, 2, 9, 10, 11, 18, 19, 20]}, {0: [31]})
        declared = []

        def choose(observation):
            actions = observation["legalActions"]
            kong = next((action for action in actions if action["type"] == "concealedKong"), None)
            if kong and not declared:
                declared.append(True)
                return kong
            return next(action for action in actions if action["type"] in ("discard", "pass"))

        game = self.run_case(wall, choose)
        self.assertTrue(declared)
        self.assertEqual(game.events["GANG"], 1)
        self.assertEqual(game.env.result["reason"], "EXHAUSTIVE_DRAW")

    def added_kong_case(self, rob):
        wait = [tile for tile in ORPHANS if tile != 31] + [0]
        wall = fixed_wall({0: [31, 31, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15],
                           1: wait, 3: [31]}, {0: [16, 31]})
        observed = []

        def choose(observation):
            actions, seat = observation["legalActions"], observation["player"]
            if observation["phase"] == "robKong":
                observed.append("rob-window")
                if rob and seat == 1:
                    return dict(type="hu")
            if seat == 0:
                for kind in ("addedKong", "pong"):
                    action = next((action for action in actions if action["type"] == kind), None)
                    if action:
                        observed.append(kind)
                        return action
            discards = [action for action in actions if action["type"] == "discard"]
            if discards:
                tile = 31 if seat == 3 and observation["concealedHand"][31] else observation["drawnTile"]
                return next((action for action in discards if action["tile"] == tile), discards[0])
            return dict(type="pass")

        game = self.run_case(wall, choose)
        self.assertIn("addedKong", observed)
        self.assertIn("rob-window", observed)
        return game

    def test_added_kong_with_replacement_draw(self):
        game = self.added_kong_case(False)
        self.assertGreaterEqual(game.events["BUGANG"], 1)

    def test_robbing_added_kong(self):
        game = self.added_kong_case(True)
        self.assertEqual(game.env.result["reason"], "ROBBING_KONG")
        self.assertEqual(game.env.result["winner"], 1)

    def test_melded_kong(self):
        wall = fixed_wall({0: [31] * 3, 3: [31]}, {0: [16]})
        observed = []

        def choose(observation):
            actions = observation["legalActions"]
            kong = next((action for action in actions if action["type"] == "meldedKong"), None)
            if kong and not observed:
                observed.append(True)
                return kong
            discards = [action for action in actions if action["type"] == "discard"]
            if discards:
                red = next((action for action in discards if action["tile"] == 31), None)
                if observation["player"] == 3 and red:
                    return red
                drawn = observation["drawnTile"]
                return next((action for action in discards if action["tile"] == drawn and drawn != 31),
                            next(action for action in discards if action["tile"] != 31))
            return dict(type="pass")

        game = self.run_case(wall, choose)
        self.assertTrue(observed)
        self.assertEqual(game.events["GANG"], 1)

    def test_comparator_detects_hidden_hand_and_hu_mask_errors(self):
        game = DifferentialGame(self.oracle, make_wall(10))
        game.output["state"]["players"][1]["hand"][0] = "F1"
        with self.assertRaises(Difference):
            game._compare()
        game = DifferentialGame(self.oracle, make_wall(10))
        game.output["output"]["display"]["canHu"][0] = 8
        with self.assertRaises(Difference):
            game._compare()

    def test_comparator_detects_wrong_terminal_score(self):
        game = DifferentialGame(self.oracle, fixed_wall({0: ORPHANS}, {0: [0]}))
        game.step({0: dict(type="hu")})
        game.output["output"]["content"]["0"] += 1
        with self.assertRaises(Difference):
            game._compare()

    def test_comparator_detects_wrong_terminal_hand(self):
        game = DifferentialGame(self.oracle, fixed_wall({0: ORPHANS}, {0: [0]}))
        game.step({0: dict(type="hu")})
        game.output["state"]["players"][1]["hand"][0] = "F1"
        with self.assertRaises(Difference):
            game._compare()


if __name__ == "__main__":
    unittest.main()
