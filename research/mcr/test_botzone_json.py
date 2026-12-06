from copy import deepcopy
import gzip
import json
import os
from pathlib import Path
import tempfile
import unittest

from arena import replay_game
from botzone_json import BotzoneEngine, import_record, validate_file
from differential import Difference
from fetch_botzone import verify, GOLDEN_NAME


FIXTURE = Path(__file__).parent / "fixtures/botzone_ron.json"


def raw_log(record):
    """Wrap a real public trace in Botzone's original judge/player packet format."""
    packets = []
    for index, turn in enumerate(record["turns"]):
        terminal = index == len(record["turns"]) - 1
        output = dict(command="finish" if terminal else "request", display=deepcopy(turn["display"]),
                      content={str(s): record["expected"]["scores"][s] for s in range(4)} if terminal else deepcopy(turn["request"]))
        packets.append(dict(verdict="OK", output=output))
        if not terminal:
            packets.append({seat: dict(response=value, verdict="OK") for seat, value in turn["responses"].items()})
    return dict(match_id=record["game_id"], log=packets,
                initdata=dict(quan=record["quan"], srand=record["srand"], walltiles=" ".join(record["wall"])))


class BotzoneJsonTests(unittest.TestCase):
    def setUp(self):
        self.record = json.loads(FIXTURE.read_text())

    def test_public_trace_imports_into_existing_replay_without_inventing_wall(self):
        replay, checked = import_record(self.record)
        self.assertEqual(checked["protocolTurns"], 62)
        self.assertEqual(replay["wallSource"], "recorded-complete")
        self.assertEqual(replay["result"]["scores"], self.record["expected"]["scores"])
        self.assertEqual(replay_game(replay["wall"], replay["actions"], replay["roundWind"]), replay["result"])

    def test_raw_and_json_encoded_botzone_packets_produce_the_same_replay(self):
        raw = raw_log(self.record)
        expected, _ = import_record(raw)
        raw["initdata"] = json.dumps(raw["initdata"])
        raw["log"] = json.dumps(raw["log"])
        repeated, _ = import_record(raw)
        self.assertEqual(expected, repeated)
        normalized, _ = import_record(self.record)
        for key in ("wall", "actions", "result", "roundWind"):
            self.assertEqual(expected[key], normalized[key])

    def test_opponents_never_receive_drawn_tile_in_generated_private_requests(self):
        engine = BotzoneEngine()
        engine.reset(self.record["wall"], self.record["quan"], self.record["srand"])
        passes = {str(s): "PASS" for s in range(4)}
        engine.step(passes)
        frame = engine.step(passes)
        self.assertTrue(frame["requests"]["0"].startswith("2 "))
        self.assertEqual([frame["requests"][str(s)] for s in (1, 2, 3)], ["3 0 DRAW"] * 3)

    def test_tampered_requests_wall_counts_fan_and_numeric_types_are_rejected(self):
        for field in ("request", "tileCnt", "canHu", "fan", "expected"):
            record = deepcopy(self.record)
            if field == "request":
                record["turns"][2]["request"]["1"] += " W1"
            elif field == "tileCnt":
                record["turns"][2]["display"]["tileCnt"][0] += 1
            elif field == "canHu":
                record["turns"][0]["display"]["canHu"][0] = False  # False == 0 must not pass.
            elif field == "fan":
                record["turns"][-1]["display"]["fanCnt"] += 1
            else:
                record["expected"]["scores"][0] += 1
            with self.subTest(field=field), self.assertRaises(Difference):
                import_record(record)

    def test_truncated_trace_illegal_action_and_unknown_tiles_are_rejected(self):
        record = deepcopy(self.record)
        record["turns"].pop()
        with self.assertRaises(ValueError):
            import_record(record)
        record = deepcopy(self.record)
        record["turns"][2]["responses"]["0"] = "PLAY F9"
        with self.assertRaises(ValueError):
            import_record(record)
        record = deepcopy(self.record)
        record["wall"][0] = "FLOWER1"
        with self.assertRaises(KeyError):
            import_record(record)

    def test_missing_complete_wall_non_ok_verdict_and_terminal_score_are_rejected(self):
        for field in ("wall", "judge", "player", "score", "packet"):
            record = raw_log(self.record)
            if field == "wall":
                del record["initdata"]["walltiles"]
            elif field == "judge":
                record["log"][0]["verdict"] = "TLE"
            elif field == "player":
                record["log"][1]["0"]["verdict"] = "INVALID"
            elif field == "packet":
                record["log"][1]["0"] = "PASS"
            else:
                record["log"][-1]["output"]["content"]["0"] += 1
            with self.subTest(field=field), self.assertRaises((ValueError, Difference)):
                import_record(record)

    def test_json_array_jsonl_gzip_and_duplicate_ids_have_explicit_reports(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for suffix, content in ((".json", json.dumps([self.record])), (".jsonl", json.dumps(self.record) + "\n"),
                                    (".jsonl.gz", json.dumps(self.record) + "\n")):
                path = root / ("input" + suffix)
                if suffix.endswith("gz"):
                    with gzip.open(path, "wt") as stream:
                        stream.write(content)
                else:
                    path.write_text(content)
                report = validate_file(path, root / "output")
                self.assertEqual((report["gamesPassed"], report["gamesFailed"]), (1, 0))
            path = root / "duplicated.json"
            path.write_text(json.dumps([self.record, self.record]))
            report = validate_file(path, root / "output")
            self.assertEqual((report["gamesPassed"], report["gamesFailed"]), (1, 1))
            self.assertIn("duplicate", report["failures"][0]["error"])
            self.assertEqual(len((root / "output/replays.jsonl").read_text().splitlines()), 1)
            path.write_text("")
            with self.assertRaisesRegex(ValueError, "no games"):
                validate_file(path, root / "output")

    def test_missing_or_corrupted_corpus_never_falls_back_or_downloads(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(ValueError):
                verify(directory)


@unittest.skipUnless(os.environ.get("TINGJING_BOTZONE_GOLDEN_DIR"),
                     "set TINGJING_BOTZONE_GOLDEN_DIR for the pinned 221-game corpus")
class GoldenCorpusTests(unittest.TestCase):
    def test_all_221_cases_full_private_protocol_scoring_and_optional_cpp(self):
        directory = Path(os.environ["TINGJING_BOTZONE_GOLDEN_DIR"])
        source = verify(directory)
        self.assertEqual(source["games"], 221)
        with tempfile.TemporaryDirectory() as output:
            report = validate_file(directory / GOLDEN_NAME, output,
                                   os.environ.get("TINGJING_MCR_ORACLE"), golden=True)
        self.assertEqual(report["failures"], [])
        self.assertEqual(report["gamesPassed"], 221)
        self.assertEqual(report["protocolTurns"], 26136)
        self.assertEqual(report["tagCoverage"]["qianggang"], 28)
        self.assertEqual(report["tagCoverage"]["gb_discrepancy"], 20)
        self.assertEqual(report["tagCoverage"]["gb_fan_diff"], 20)
        if os.environ.get("TINGJING_MCR_ORACLE"):
            self.assertEqual(report["cppStateChecks"], 25867)


if __name__ == "__main__":
    unittest.main()
