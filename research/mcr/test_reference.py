import copy
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

import reference


def counts(*tiles):
    result = [0] * 34
    for tile in tiles:
        result[tile] += 1
    return result


def chow(start):
    return dict(type="chow", tiles=[start, start + 1, start + 2],
                fromPlayer="left", claimedTile=start)


def request(hand, melds=None, winning_tile=None):
    return dict(
        schemaVersion=1, rulesetId="mcr-botzone", concealedHand=hand,
        selfMelds=melds or [],
        winningTile=winning_tile if winning_tile is not None else next(i for i, n in enumerate(hand) if n),
        context=dict(winBy="discard", seatWind=0, roundWind=0, flowerCount=0,
                     is4thTile=False, isAboutKong=False, isWallLast=False),
    )


def threshold_hand(eight=True):
    # Four exposed chows plus a dragon pair. 6 Melded Hand + 1 Two Terminal
    # Chows (+ 1 Mixed Double Chow for the eight-point version).
    return request(counts(31, 31), [chow(0), chow(6), chow(12), chow(21 if eight else 23)], 31)


class McrReferenceTests(unittest.TestCase):
    def setUp(self):
        reference.load_engine.cache_clear()

    def score(self, data):
        result = reference.score_hand(data)
        self.assertTrue(result["ok"], result)
        return result

    def test_all_tile_codes_follow_tingjing_suit_order(self):
        expected = ["W" + str(i) for i in range(1, 10)]
        expected += ["B" + str(i) for i in range(1, 10)]
        expected += ["T" + str(i) for i in range(1, 10)]
        expected += ["F1", "F2", "F3", "F4", "J1", "J2", "J3"]
        self.assertEqual([reference.tile_code(i) for i in range(34)], expected)

    def test_eight_point_boundary(self):
        low = self.score(threshold_hand(False))
        high = self.score(threshold_hand())
        self.assertEqual((low["isWinning"], low["qualifyingFan"], low["isLegalWin"]), (True, 7, False))
        self.assertEqual((high["totalFan"], high["isLegalWin"]), (8, True))
        self.assertEqual(low["reason"], "BELOW_MINIMUM_FAN")
        self.assertEqual(high["reason"], "LEGAL_WIN")

    def test_flowers_cannot_satisfy_eight_point_minimum(self):
        data = threshold_hand(False)
        data["context"]["flowerCount"] = 1
        result = self.score(data)
        self.assertEqual((result["totalFan"], result["qualifyingFan"], result["isLegalWin"]), (8, 7, False))
        self.assertIn("花牌", [fan["name"] for fan in result["patterns"]])

    def test_seven_pairs_is_24_and_orphans_is_88(self):
        seven = request(counts(0, 0, 3, 3, 6, 6, 10, 10, 13, 13, 20, 20, 27, 27), winning_tile=27)
        orphans = request(counts(0, 0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33), winning_tile=0)
        for data, name, total in [(seven, "七对", 24), (orphans, "十三幺", 88)]:
            with self.subTest(name=name):
                result = self.score(data)
                self.assertTrue(result["isLegalWin"])
                self.assertEqual(result["totalFan"], total)
                self.assertEqual([fan["name"] for fan in result["patterns"]], [name])

    def test_multiple_decompositions_choose_seven_shifted_pairs(self):
        data = request(counts(0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6), winning_tile=6)
        result = self.score(data)
        self.assertEqual(result["totalFan"], 88)
        self.assertEqual([fan["name"] for fan in result["patterns"]], ["连七对"])

    def test_mcr_chicken_hand_is_eight(self):
        data = request(counts(24, 25, 26, 29, 29), [chow(1), chow(5), chow(11)], 26)
        result = self.score(data)
        self.assertEqual(result["totalFan"], 8)
        self.assertEqual([fan["name"] for fan in result["patterns"]], ["无番和"])

    def test_kong_and_win_context_change_patterns(self):
        melds = [dict(type="kong", kongType="concealed", tiles=[27] * 4, open=False),
                 dict(type="pong", tiles=[31] * 3, fromPlayer="left"), chow(12)]
        data = request(counts(23, 24, 25, 4, 4), melds, 4)
        before = self.score(data)
        self.assertEqual(before["totalFan"], 15)
        data["context"].update(winBy="selfDraw", isAboutKong=True)
        after = self.score(data)
        self.assertEqual(after["totalFan"], 23)
        names = [fan["name"] for fan in after["patterns"]]
        self.assertIn("杠上开花", names)
        self.assertNotIn("自摸", names)  # Excluded by the higher scoring pattern.

    def test_exposed_and_added_kongs_have_real_pack_semantics(self):
        for kind in ("melded", "added"):
            with self.subTest(kind=kind):
                data = request(counts(23, 24, 25, 4, 4), [
                    dict(type="kong", kongType=kind, tiles=[27] * 4, fromPlayer="opposite"),
                    dict(type="pong", tiles=[31] * 3, fromPlayer="right"), chow(12)], 4)
                result = self.score(data)
                self.assertTrue(result["isLegalWin"])
                self.assertIn("明杠", [fan["name"] for fan in result["patterns"]])
                self.assertEqual(reference.engine_arguments(data)["pack"][0], ("GANG", "F1", 2))

    def test_chow_offers_use_position_not_player_number(self):
        for position in range(3):
            data = threshold_hand()
            data["selfMelds"][0]["claimedTile"] = position
            arguments = reference.engine_arguments(data)
            self.assertEqual(arguments["pack"][0], ("CHI", "W2", position + 1))
            self.assertEqual(self.score(data)["totalFan"], 8)

    def test_nonwinning_hand_is_not_an_engine_failure(self):
        data = request(counts(*([0] * 4 + [10] * 4 + [20] * 4 + [27, 31])), winning_tile=31)
        result = self.score(data)
        self.assertEqual((result["isWinning"], result["isLegalWin"], result["reason"]),
                         (False, False, "NOT_WINNING"))

    def test_strict_inputs_reject_missing_or_inconsistent_information(self):
        invalid = []
        for key in ("schemaVersion", "rulesetId", "winningTile", "context"):
            data = threshold_hand()
            del data[key]
            invalid.append(data)
        for key in threshold_hand()["context"]:
            data = threshold_hand()
            del data["context"][key]
            invalid.append(data)
        data = threshold_hand()
        data["concealedHand"][31] = 1  # The input must include the winning tile.
        invalid.append(data)
        data = threshold_hand()
        data["winningTile"] = 30
        invalid.append(data)
        for field, value in [("flowerCount", True), ("seatWind", 4), ("isWallLast", 0)]:
            data = threshold_hand()
            data["context"][field] = value
            invalid.append(data)
        for data in invalid:
            with self.subTest(data=data):
                result = reference.score_hand(data)
                self.assertFalse(result["ok"])
                self.assertEqual(result["error"]["code"], "INVALID_INPUT")

    def test_invalid_melds_and_excess_tile_copies_are_rejected(self):
        for mutation in (
            dict(fromPlayer="right"), dict(claimedTile=None), dict(open=False),
            dict(tiles=[0, 1, 3]), dict(owner="left"), dict(fromPlayer=[]),
        ):
            data = threshold_hand()
            data["selfMelds"][0].update(mutation)
            self.assertEqual(reference.score_hand(data)["error"]["code"], "INVALID_INPUT")
        data = threshold_hand()
        data["selfMelds"] = [dict(type="pong", tiles=[31] * 3, fromPlayer="left")] * 4
        self.assertEqual(reference.score_hand(data)["error"]["code"], "INVALID_INPUT")

    def test_no_mutation_and_engine_provenance(self):
        data = threshold_hand()
        original = copy.deepcopy(data)
        result = self.score(data)
        self.assertEqual(data, original)
        self.assertEqual(result["rulesetId"], "mcr-botzone")
        self.assertEqual(result["engine"]["version"], "1.3.0")

    def test_wrong_engine_version_fails_explicitly(self):
        with patch("reference.metadata.version", return_value="1.4.0"):
            result = reference.score_hand(threshold_hand())
        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "ENGINE_VERSION_MISMATCH")
        self.assertNotIn("version", result["engine"])

    def test_json_lines_errors_do_not_hide_later_results(self):
        lines = "{broken\n" + json.dumps(threshold_hand()) + "\n"
        process = subprocess.run([sys.executable, str(Path(reference.__file__))],
                                 input=lines, text=True, capture_output=True, check=False)
        self.assertEqual(process.returncode, 1)
        results = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual(results[0]["error"]["code"], "INVALID_JSON")
        self.assertEqual(results[1]["line"], 2)
        self.assertTrue(results[1]["isLegalWin"])
        self.assertEqual(process.stderr, "")

    def test_missing_backend_never_falls_back_to_local_rules(self):
        process = subprocess.run([sys.executable, "-S", str(Path(reference.__file__))],
                                 input=json.dumps(threshold_hand()) + "\n", text=True,
                                 capture_output=True, check=False)
        result = json.loads(process.stdout)
        self.assertEqual(process.returncode, 1)
        self.assertEqual(result["error"]["code"], "ENGINE_UNAVAILABLE")
        self.assertNotIn("totalFan", result)


if __name__ == "__main__":
    unittest.main()
