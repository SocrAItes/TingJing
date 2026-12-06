from collections import Counter
from copy import deepcopy
import unittest

from environment import MahjongEnvironment, make_wall


ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]


def position(hands=None, melds=None, phase="respond", current=0, tile=31):
    """Construct physically valid, focused mid-game positions for rule tests."""
    hands, melds = hands or {}, melds or {}
    env = MahjongEnvironment(make_wall(1))
    env.hands = [[0] * 34 for _ in range(4)]
    env.melds = [deepcopy(melds.get(seat, [])) for seat in range(4)]
    env.discards = [[] for _ in range(4)]
    env.events, env.result = [], None
    env.current, env.phase = current, phase
    env.drawn_tile = tile if phase == "draw" else None
    env.about_kong = False
    env.pending = dict(type="discard", player=current, tile=tile) if phase == "respond" else None
    if phase == "respond":
        env.discards[current].append(tile)
    stock = Counter({tile: 4 for tile in range(34)})
    for seat in range(4):
        for meld in env.melds[seat]:
            stock.subtract(meld["tiles"])
        stock.subtract(env.discards[seat])
        for other in hands.get(seat, []):
            env.hands[seat][other] += 1
            stock[other] -= 1
    assert min(stock.values()) >= 0, "invalid test fixture"
    for seat in range(4):
        target = 13 - 3 * len(env.melds[seat]) + int(phase == "draw" and current == seat)
        if seat in hands:
            assert sum(env.hands[seat]) == target
        while sum(env.hands[seat]) < target:
            other = next(other for other in reversed(range(34)) if stock[other] > 0)
            env.hands[seat][other] += 1
            stock[other] -= 1
    remaining = list(stock.elements())
    env.walls = [remaining[seat::4] for seat in range(4)]
    env.assert_invariants()
    return env


def passes(env):
    return {seat: dict(type="pass") for seat in env.players_to_act}


class EnvironmentTests(unittest.TestCase):
    def test_wall_validation_dealing_and_personal_walls(self):
        wall = make_wall(123)
        self.assertEqual(wall, make_wall(123))
        self.assertNotEqual(wall, make_wall(124))
        env = MahjongEnvironment(wall)
        self.assertEqual([sum(hand) for hand in env.hands], [14, 13, 13, 13])
        self.assertEqual([len(part) for part in env.walls], [20, 21, 21, 21])
        self.assertEqual(env.drawn_tile, wall[20])
        self.assertEqual(Counter({i: n for i, n in enumerate(env.hands[1]) if n}), Counter(wall[55:68]))
        env.assert_invariants()
        for invalid in (wall[:-1], [0] * 136, [True] + wall[1:], [-1] + wall[1:]):
            with self.assertRaises(ValueError):
                MahjongEnvironment(invalid)

    def test_private_hands_and_walls_do_not_enter_observations(self):
        env = MahjongEnvironment(make_wall(17))
        before = env.observation(0)
        a = next(tile for tile, count in enumerate(env.hands[1]) if count)
        b = next(tile for tile, count in enumerate(env.hands[2]) if count and tile != a)
        env.hands[1][a] -= 1
        env.hands[2][a] += 1
        env.hands[2][b] -= 1
        env.hands[1][b] += 1
        self.assertEqual(before, env.observation(0))
        self.assertNotIn("walls", before)
        self.assertNotIn("initial_wall", before)
        self.assertIsNone(env.observation(1)["drawnTile"])
        before["concealedHand"][0] = 99
        before["events"].clear()
        self.assertNotEqual(before, env.observation(0))
        env.assert_invariants()

    def test_illegal_actions_are_atomic_and_strict(self):
        env = MahjongEnvironment(make_wall(17))
        before = deepcopy(env.__dict__)
        for moves in ({}, {0: dict(type="discard", tile=99)}, {"0": dict(type="hu")},
                      {0: dict(type="discard", tile=True)}):
            with self.assertRaises(ValueError):
                env.step(moves)
            self.assertEqual(env.__dict__, before)

    def test_discard_responses_are_simultaneous(self):
        env = MahjongEnvironment(make_wall(17))
        discard = next(action for action in env.legal_actions(0) if action["type"] == "discard")
        env.step({0: discard})
        before = deepcopy(env.__dict__)
        self.assertEqual(env.players_to_act, (1, 2, 3))
        with self.assertRaises(ValueError):
            env.step({1: dict(type="pass")})
        self.assertEqual(before, env.__dict__)
        env.step(passes(env))
        self.assertEqual((env.phase, env.current), ("draw", 1))
        env.assert_invariants()

    def test_hu_precedes_pong_and_uses_mcr_discard_settlement(self):
        env = position(hands={2: [0, 0, 3, 3, 6, 6, 10, 10, 13, 13, 20, 20, 31],
                              1: [31, 31, 1, 2, 4, 5, 7, 8, 11, 12, 14, 15, 16]})
        self.assertIn(dict(type="pong", tile=31), env.legal_actions(1))
        env.step({1: dict(type="pong", tile=31), 2: dict(type="hu"), 3: dict(type="pass")})
        self.assertEqual(env.result["winner"], 2)
        fan = env.result["scoring"]["totalFan"]
        self.assertEqual(fan, 24)
        self.assertEqual(env.result["scores"], [-32, -8, 48, -8])
        env.assert_invariants()

    def test_multiple_hu_uses_nearest_player(self):
        wait = [tile for tile in ORPHANS if tile != 27] + [0]
        env = position(hands={1: wait, 2: wait}, tile=27)
        env.step({1: dict(type="hu"), 2: dict(type="hu"), 3: dict(type="pass")})
        self.assertEqual(env.result["winner"], 1)
        env.assert_invariants()

    def test_pong_precedes_chow_and_claim_requires_discard(self):
        env = position(hands={1: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
                              2: [1, 1, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]}, tile=1)
        self.assertIn(dict(type="chow", tiles=[0, 1, 2]), env.legal_actions(1))
        env.step({1: dict(type="chow", tiles=[0, 1, 2]), 2: dict(type="pong", tile=1), 3: dict(type="pass")})
        self.assertEqual((env.phase, env.current), ("discard", 2))
        self.assertEqual(len(env.melds[2]), 1)
        self.assertEqual(env.discards[0], [])
        self.assertTrue(all(action["type"] == "discard" for action in env.legal_actions(2)))
        env.assert_invariants()

    def test_chow_is_only_from_previous_player_and_records_claimed_tile(self):
        env = position(hands={1: [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]}, tile=1)
        for seat in (2, 3):
            self.assertNotIn("chow", [action["type"] for action in env.legal_actions(seat)])
        moves = passes(env)
        moves[1] = dict(type="chow", tiles=[0, 1, 2])
        env.step(moves)
        self.assertEqual(env.melds[1][0]["claimedTile"], 1)
        self.assertEqual(env.melds[1][0]["fromPlayer"], "left")
        env.assert_invariants()

    def test_concealed_kong_hides_tile_and_draws_replacement(self):
        env = position(hands={0: [27] * 4 + [0, 1, 2, 9, 10, 11, 18, 19, 20, 31]}, phase="draw", tile=31)
        env.step({0: dict(type="concealedKong", tile=27)})
        self.assertTrue(env.about_kong)
        self.assertEqual(sum(env.hands[0]), 11)
        self.assertEqual(env.observation(0)["melds"][0][0]["tiles"], [27] * 4)
        self.assertIsNone(env.observation(1)["melds"][0][0]["tiles"])
        self.assertNotIn("tile", env.observation(1)["events"][-2])
        env.assert_invariants()

    def test_added_kong_can_be_robbed_before_committing_the_meld(self):
        wait = [tile for tile in ORPHANS if tile != 31] + [0]
        meld = dict(type="pong", tiles=[31] * 3, fromPlayer="left", owner="self", open=True)
        env = position(hands={0: [31, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14], 1: wait},
                       melds={0: [meld]}, phase="draw", tile=31)
        env.step({0: dict(type="addedKong", tile=31)})
        self.assertEqual(env.phase, "robKong")
        self.assertEqual(env.melds[0][0]["type"], "pong")
        env.assert_invariants()
        moves = passes(env)
        moves[1] = dict(type="hu")
        env.step(moves)
        self.assertEqual(env.result["reason"], "ROBBING_KONG")
        self.assertEqual(env.result["winner"], 1)
        self.assertEqual(env.melds[0][0]["type"], "pong")
        self.assertEqual(sum(env.result["scores"]), 0)
        env.assert_invariants()

    def test_added_kong_passes_upgrade_then_replacement_draw(self):
        meld = dict(type="pong", tiles=[31] * 3, fromPlayer="left", owner="self", open=True)
        env = position(hands={0: [31, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14]},
                       melds={0: [meld]}, phase="draw", tile=31)
        env.step({0: dict(type="addedKong", tile=31)})
        env.step(passes(env))
        self.assertEqual((env.phase, env.current), ("draw", 0))
        self.assertEqual(env.melds[0][0]["kongType"], "added")
        self.assertTrue(env.about_kong)
        env.assert_invariants()

    def test_melded_kong_draws_from_claimants_wall(self):
        env = position(hands={2: [31] * 3 + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]})
        before = [len(wall) for wall in env.walls]
        moves = passes(env)
        moves[2] = dict(type="meldedKong", tile=31)
        env.step(moves)
        self.assertEqual(env.current, 2)
        self.assertEqual(len(env.walls[2]), before[2] - 1)
        self.assertEqual(env.melds[2][0]["kongType"], "melded")
        env.assert_invariants()

    def test_last_personal_wall_ends_game_and_blocks_claims(self):
        env = position(hands={1: [31, 31, 1, 2, 4, 5, 7, 8, 11, 12, 14, 15, 16]})
        env.walls[2].extend(env.walls[1])
        env.walls[1].clear()
        self.assertEqual(env.legal_actions(1), [dict(type="pass")])
        env.step(passes(env))
        self.assertEqual(env.result["scores"], [0] * 4)
        self.assertEqual(env.result["reason"], "EXHAUSTIVE_DRAW")
        env.assert_invariants()

    def test_self_draw_scores_are_zero_sum(self):
        env = position(hands={0: ORPHANS + [0]}, phase="draw", tile=0)
        env.step({0: dict(type="hu")})
        fan = env.result["scoring"]["totalFan"]
        self.assertEqual(env.result["scores"], [3 * (8 + fan)] + [-(8 + fan)] * 3)
        self.assertEqual(sum(env.result["scores"]), 0)
        env.assert_invariants()

    def test_chow_does_not_cross_suit_boundaries(self):
        env = position(hands={1: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]}, tile=8)
        self.assertNotIn("chow", [action["type"] for action in env.legal_actions(1)])

    def test_last_tile_win_is_available_with_last_tile_fan(self):
        melds = [dict(type="chow", tiles=tiles, fromPlayer="left", claimedTile=tiles[0])
                 for tiles in ([0, 1, 2], [6, 7, 8], [12, 13, 14], [21, 22, 23])]
        env = position(hands={0: [31, 31]}, melds={0: melds}, phase="draw", tile=31)
        env.walls[2].extend(env.walls[1])
        env.walls[1].clear()
        env.step({0: dict(type="hu")})
        self.assertIn("妙手回春", [fan["name"] for fan in env.result["scoring"]["patterns"]])
        env.assert_invariants()


if __name__ == "__main__":
    unittest.main()
