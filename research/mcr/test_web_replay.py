import base64
from copy import deepcopy
import gzip
import importlib.util
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

from botzone_json import import_record
from environment import MahjongEnvironment
from game_store import GameStore
from web_replay import ReplayLibrary


FIXTURE = Path(__file__).parent / "fixtures/botzone_ron.json"


def upload_bytes(data):
    return base64.b64encode(data).decode()


class WebReplayTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.path = Path(self.directory.name) / "games.sqlite3"
        self.store = GameStore(self.path)
        self.library = ReplayLibrary(self.store)
        self.record = json.loads(FIXTURE.read_text())

    def tearDown(self):
        self.directory.cleanup()

    def import_fixture(self):
        return self.library.import_upload("fixture.json", upload_bytes(FIXTURE.read_bytes()))["replayIds"][0]

    def test_imports_persist_and_deduplicate_without_changing_current_game(self):
        sentinel = dict(gameId="active", result=None, decisions=[])
        self.store.save(sentinel)
        before = self.store.get()
        replay_id = self.import_fixture()
        again = self.library.import_upload("renamed.jsonl.gz", upload_bytes(gzip.compress(FIXTURE.read_bytes())))
        self.assertEqual((again["added"], again["duplicates"]), (0, 1))
        self.assertEqual(again["replayIds"], [replay_id])
        restored = ReplayLibrary(GameStore(self.path))
        self.assertEqual(restored.catalog()["importedCount"], 1)
        self.assertEqual(restored.review(replay_id)["source"]["source"], "imported")
        self.assertEqual(self.store.get(), before)

    def test_all_four_private_views_and_steps_match_the_original_replay(self):
        replay_id = self.import_fixture()
        replay, _ = import_record(self.record)
        for index in (0, 1, 10, len(replay["actions"])):
            env = MahjongEnvironment(replay["wall"], replay["roundWind"])
            for moves in replay["actions"][:index]:
                env.step(moves)
            for seat in range(4):
                view = self.library.review(replay_id, index, seat)
                self.assertEqual(view["observation"], env.observation(seat))
                self.assertIsNone(view["suggestion"])
                self.assertNotIn("wall", view)
                self.assertNotIn("hands", view["observation"])
                if env.result:
                    self.assertEqual(view["reveal"]["hands"], env.hands)
                    self.assertEqual(view["reveal"]["melds"], env.melds)
                else:
                    self.assertIsNone(view["reveal"])
        final = self.library.review(replay_id, len(replay["actions"]))
        self.assertEqual(final["actualActions"], [])
        self.assertEqual(final["observation"]["result"], replay["result"])

    def test_export_reimports_and_metadata_is_returned_as_data(self):
        record = deepcopy(self.record)
        record["players"][0] = '<img src=x onerror="alert(1)">'
        result = self.library.import_upload("file.json", upload_bytes(json.dumps(record).encode()))
        replay_id = result["replayIds"][0]
        exported = self.library.export(replay_id)
        self.assertEqual(exported["players"][0], record["players"][0])
        repeated = self.library.import_upload("export.json", upload_bytes(json.dumps(exported).encode()))
        self.assertEqual(repeated["duplicates"], 1)
        exported["wall"].clear()
        self.assertEqual(len(self.library.export(replay_id)["wall"]), 136)

    def test_invalid_batch_is_atomic_and_does_not_keep_a_valid_prefix(self):
        bad = deepcopy(self.record)
        bad["turns"][-1]["display"]["fanCnt"] += 1
        with self.assertRaisesRegex(ValueError, "第 2 局"):
            self.library.import_upload("mixed.json", upload_bytes(json.dumps([self.record, bad]).encode()))
        self.assertEqual(self.library.catalog()["importedCount"], 0)

    def test_sqlite_batch_failure_rolls_back_all_imported_rows(self):
        with sqlite3.connect(str(self.path)) as db:
            db.execute("CREATE TRIGGER fail_replay BEFORE INSERT ON replays WHEN NEW.replay_id = 'second' BEGIN SELECT RAISE(ABORT, 'disk full'); END")
        with self.assertRaises(sqlite3.Error):
            self.store.save_replays([dict(metadata=dict(replayId="first")), dict(metadata=dict(replayId="second"))])
        self.assertEqual(self.store.list_replays(), [])

    def test_bad_encoding_gzip_bounds_and_bad_view_indices_are_rejected(self):
        for filename, data in (("bad.json", "!!"), ("bad.exe", "e30="), ("bad.json.gz", upload_bytes(b"not gzip")),
                               ("empty.json", upload_bytes(b"[]"))):
            with self.subTest(filename=filename), self.assertRaises(ValueError):
                self.library.import_upload(filename, data)
        with patch("web_replay.MAX_UPLOAD", 64), self.assertRaisesRegex(ValueError, "解压"):
            self.library.import_upload("bomb.json.gz", upload_bytes(gzip.compress(b"x" * 300)))
        replay_id = self.import_fixture()
        for index, seat in ((-1, 0), (10000, 0), (True, 0), (0, -1), (0, 4), (0, True)):
            with self.subTest(index=index, seat=seat), self.assertRaises(ValueError):
                self.library.review(replay_id, index, seat)

    def test_missing_golden_files_are_reported_and_uploads_still_work(self):
        library = ReplayLibrary(self.store, Path(self.directory.name) / "missing")
        self.assertEqual(library.catalog()["goldenCount"], 0)
        self.assertIn("边界案例暂不可用", library.catalog()["goldenError"])
        self.assertEqual(library.import_upload("file.json", upload_bytes(FIXTURE.read_bytes()))["added"], 1)


@unittest.skipUnless(importlib.util.find_spec("numpy"), "install requirements-learning.txt for local UI HTTP tests")
class TileArtHttpTests(unittest.TestCase):
    def test_tile_atlas_is_served_with_immutable_cache_and_game_data_is_not_cached(self):
        from serve_policy import make_handler
        handler = make_handler(None)
        handler.log_message = lambda *args: None
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = "http://127.0.0.1:" + str(server.server_port)
        try:
            with urllib.request.urlopen(base + "/tile-art/tiles-ivory-48806e21e8e7.png") as response:
                self.assertEqual(response.headers["Content-Type"], "image/png")
                self.assertIn("immutable", response.headers["Cache-Control"])
                self.assertEqual(response.read(), (FIXTURE.parent.parent / "assets/tiles-ivory-48806e21e8e7.png").read_bytes())
            with urllib.request.urlopen(base + "/game") as response:
                self.assertEqual(response.headers["Cache-Control"], "no-store")
                self.assertEqual(json.load(response), dict(game=None))
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


@unittest.skipUnless(os.environ.get("TINGJING_BOTZONE_GOLDEN_DIR"), "set TINGJING_BOTZONE_GOLDEN_DIR for browser catalog tests")
class GoldenReplayTests(unittest.TestCase):
    def test_all_221_cases_open_from_the_browser_library(self):
        library = ReplayLibrary(None, Path(os.environ["TINGJING_BOTZONE_GOLDEN_DIR"]))
        catalog = library.catalog()
        self.assertEqual(catalog["goldenCount"], 221)
        self.assertEqual(catalog["tags"]["qianggang"], 28)
        for game in catalog["games"]:
            view = library.review(game["replayId"])
            self.assertEqual(view["index"], 0)
            self.assertEqual(view["observation"]["player"], 0)
            final = library.review(game["replayId"], view["total"])
            self.assertEqual(final["observation"]["result"]["scores"], game["scores"])


@unittest.skipUnless(os.environ.get("TINGJING_IJCAI_DIR"), "set TINGJING_IJCAI_DIR for HTTP replay tests")
class ReplayHttpTests(unittest.TestCase):
    def test_http_import_review_export_restart_and_live_game_isolation(self):
        from ijcai_policy import load_bundle
        from serve_policy import make_handler
        model_directory = Path(os.environ["TINGJING_IJCAI_DIR"])
        bundle = load_bundle(str(model_directory.resolve()))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "games.sqlite3"
            current = None
            replay_id = None
            for round_index in range(2):
                handler = make_handler(bundle, model_directory, GameStore(path))
                handler.log_message = lambda *args: None
                server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = "http://127.0.0.1:" + str(server.server_port)

                def request(route, payload=None, origin=None):
                    headers = {"Content-Type": "application/json"}
                    if origin:
                        headers["Origin"] = origin
                    data = None if payload is None else json.dumps(dict(rulesetId="mcr-botzone", **payload)).encode()
                    with urllib.request.urlopen(urllib.request.Request(base + route, data=data, headers=headers)) as response:
                        return json.load(response)

                try:
                    if round_index == 0:
                        current = request("/game/new", {})["game"]
                        payload = dict(filename="match.json", dataBase64=upload_bytes(FIXTURE.read_bytes()))
                        with self.assertRaises(urllib.error.HTTPError) as error:
                            request("/replays/import", payload, "https://unrelated.example")
                        self.assertEqual(error.exception.code, 400)
                        imported = request("/replays/import", payload)
                        self.assertEqual(imported["added"], 1)
                        replay_id = imported["replayIds"][0]
                    self.assertEqual(request("/replays")["importedCount"], 1)
                    view = request("/replays/review?replayId=" + replay_id + "&index=1&seat=3")["review"]
                    self.assertEqual(view["observation"]["player"], 3)
                    self.assertEqual(view["kind"], "external")
                    self.assertEqual(request("/replays/export?replayId=" + replay_id)["game_id"], json.loads(FIXTURE.read_text())["game_id"])
                    self.assertEqual(request("/game")["game"], current)
                    self.assertEqual(len(request("/games")["games"]), 1)
                finally:
                    server.shutdown()
                    server.server_close()
                    thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
