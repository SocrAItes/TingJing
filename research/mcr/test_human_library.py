from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

from coach import CoachLibrary
from game_store import GameStore
from human_library import HumanGame, HumanLibrary
from human_sources import DEFAULT_DIRECTORY, SPEC_PATH, prepare
from human_styles import game_style, STYLES
from tziakcha_replay import TziakchaReplay
from web_replay import ReplayLibrary


FIXTURE = Path(__file__).parent / "fixtures/tziakcha_m2xcgq2s.json"


def fixture_game():
    record = json.loads(FIXTURE.read_text())
    source = dict(record=record, referenceSeat=1, originalUrl="https://example.test/record/M2xCGQ2s",
                  archiveUrl="https://example.test/archive", sha256="fixture-only",
                  qualification=dict(name="alaya23", playerId="gaHB4QjF", kind="test-fixture"))
    return HumanGame(source, TziakchaReplay(record))


class HumanCoachingTests(unittest.TestCase):
    def test_concealed_kong_still_counts_as_closed_hand(self):
        replay = SimpleNamespace(events=[dict(type="concealedKong", player=2)],
                                 melds=[[], [], [dict(open=False)], []])
        style = game_style(replay, 2)
        self.assertEqual(style["cases"], ["closed", "kong"])
        self.assertFalse(style["opened"])
        self.assertEqual(style["calls"]["concealedKong"], 1)
        self.assertEqual(game_style(replay, 0)["cases"], ["closed"])

    def test_original_choices_are_separate_from_analysis_and_learning_topics(self):
        game = fixture_game()
        library = CoachLibrary(None, lambda _: game)
        summary = library.summary(game.id)
        self.assertEqual((summary["total"], summary["source"]["kind"]), (8, "human-record"))
        self.assertTrue(summary["focusCount"])
        self.assertIn("不是参赛者失误", summary["note"])
        self.assertTrue(any(not game.review(c["index"])["coaching"]["focus"]["isFocus"]
                            for c in summary["questions"] if c["focus"]["isFocus"]))
        for index, decision in enumerate(game.decisions):
            view = game.review(index)
            self.assertEqual(view["observation"]["player"], 1)
            self.assertEqual(view["actualAction"], decision["action"])
            self.assertEqual(view["coaching"]["referenceKind"], "human-record")
            self.assertEqual(view["coaching"]["candidates"], [])
            self.assertIsNone(view["coaching"]["comparison"]["referenceProbability"])
            self.assertIn("原谱", view["coaching"]["comparison"]["message"])
        view["observation"]["concealedHand"].clear()
        self.assertEqual(len(game.review(index)["observation"]["concealedHand"]), 34)

    def test_question_hides_future_and_original_choice_and_attempt_recovers(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state.sqlite3"
            store = GameStore(path)
            store.save(dict(gameId="current-sentinel", result=None, decisions=[]))
            before = store.get()
            game = fixture_game()
            library = CoachLibrary(store, lambda _: game)
            question = library.question(game.id, 0)
            self.assertEqual(question["kind"], "expert")
            self.assertIsNone(question["feedback"])
            self.assertIsNone(question["attempt"])
            self.assertIsNone(question["observation"]["result"])
            for field in ("actualAction", "suggestion", "coaching", "reveal", "wall", "focus", "exerciseFocus", "benchmark"):
                self.assertNotIn(field, question)
            self.assertNotIn("scores", question["source"])
            self.assertNotIn("step", question["source"])
            for field in ("style", "tags", "referenceProfile", "scores"):
                self.assertNotIn(field, question["source"])
            self.assertIn("原谱参赛者选择", question["prompt"])
            reference = game.review(0)["actualAction"]
            chosen = next(a for a in question["observation"]["legalActions"] if a != reference)
            answer = library.answer(game.id, 0, chosen)
            self.assertEqual(answer["coaching"]["comparison"]["status"], "different")
            self.assertIn("不据此判错", answer["coaching"]["comparison"]["message"])
            self.assertEqual(answer["attempt"]["assessment"], answer["coaching"]["focus"])
            self.assertEqual(answer["coaching"]["suggestion"], reference)
            restored = CoachLibrary(GameStore(path), lambda _: fixture_game())
            self.assertEqual(restored.question(game.id, 0)["feedback"], answer["coaching"])
            self.assertEqual(restored.summary(game.id)["practiced"], 1)
            self.assertEqual(store.get(), before)
            with self.assertRaises(ValueError):
                restored.answer(game.id, 0, dict(type="discard", tile=True))

    def test_export_removes_network_metadata_and_terminal_reveals_actual_hands(self):
        game = fixture_game()
        game.source["record"]["step"]["r"] = "private-address"
        game.source["record"]["step"]["p"][0]["r"] = "private-address"
        exported = game.replay(game.id)
        self.assertNotIn("private-address", json.dumps(exported))
        final = game.frame(len(game.replay_data.frames) - 1, 1)
        self.assertEqual(sum(final["reveal"]["hands"][1]), 14)
        self.assertEqual(final["observation"]["concealedHand"], final["reveal"]["hands"][1])
        self.assertEqual(final["observation"]["result"]["reason"], "DISCARD_WIN")
        with self.assertRaises(ValueError):
            game.frame(True, 1)
        with self.assertRaises(ValueError):
            game.review(-1)


@unittest.skipUnless(DEFAULT_DIRECTORY.exists(), "install the pinned source corpus")
class InstalledHumanLibraryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.library = HumanLibrary(DEFAULT_DIRECTORY)

    def test_verified_corpus_manual_reference_seats_and_concealed_kong_privacy(self):
        library = self.library
        self.assertIsNone(library.error)
        self.assertEqual(len(library.games), 128)
        self.assertEqual(library.rejected, [])
        self.assertEqual(sum(len(g.decisions) for g in library.games.values()), 1566)
        saw_concealed = False
        for game in library.games.values():
            self.assertEqual(game.source["record"]["step"]["p"][game.seat]["i"], game.info["referencePlayer"])
            for decision in game.decisions:
                obs = game.replay_data.observation(decision["frame"], game.seat)
                self.assertIn(decision["action"], obs["legalActions"])
            frames = game.replay_data.frames
            # Four private views at each phase, plus every concealed-kong boundary.
            indices = {0, len(frames) - 2}
            indices.update(next(i for i, f in enumerate(frames[:-1]) if f["phase"] == phase) for phase in {f["phase"] for f in frames[:-1]})
            indices.update(i for i, f in enumerate(frames[:-1]) if f["action"] and f["action"]["type"] == "concealedKong")
            for index in indices:
                for seat in range(4):
                    view = game.frame(index, seat)
                    self.assertIsNone(view["reveal"])
                    for event in view["observation"]["events"]:
                        if event["type"] in ("draw", "concealedKong") and event["player"] != seat:
                            self.assertNotIn("tile", event)
                    for item in view["actualActions"]:
                        if item["action"]["type"] == "concealedKong" and item["player"] != seat:
                            saw_concealed = True
                            self.assertNotIn("tile", item["action"])
                    if view["observation"]["phase"] == "respond":
                        self.assertIsNotNone(view["observation"]["pending"])
        self.assertTrue(saw_concealed)
        self.assertEqual(library.game("human-B9Pkegn7").info["decisions"], 15)

    def test_catalog_failure_is_explicit_and_does_not_claim_any_human_records(self):
        with tempfile.TemporaryDirectory() as directory:
            catalog = ReplayLibrary(None, human_directory=directory).catalog()
            self.assertEqual(catalog["humanCount"], 0)
            self.assertTrue(catalog["humanError"])

    def test_four_players_have_independent_provenance_samples_and_style_cases(self):
        profiles = {p["name"]: p for p in self.library.players}
        expected = {"alaya23": (32, 398, 19, 0), "吴下阿濛": (32, 388, 19, 0),
                    "sdmt": (32, 436, 18, 0), "zumgze": (32, 344, 17, 16)}
        self.assertEqual(set(profiles), set(expected))
        self.assertEqual(sum(p["rejectedRounds"] for p in profiles.values()), 0)
        styles = set()
        for name, facts in expected.items():
            profile = profiles[name]
            self.assertEqual(tuple(profile[k] for k in ("games", "manualDecisions", "openRounds", "chagaRounds")), facts)
            self.assertEqual(profile["sessions"], 2)
            self.assertEqual(profile["qualification"]["name"], name)
            self.assertIn(profile["playerId"], profile["qualification"]["profileUrl"])
            self.assertIn("仅描述", profile["caveat"])
            game = next(g for g in self.library.games.values() if g.info["referencePlayer"] == profile["playerId"] and g.decisions)
            question = CoachLibrary(None, self.library.game).question(game.id, 0)
            self.assertEqual(question["source"]["referenceName"], name)
            self.assertEqual(question["observation"]["player"], game.seat)
            self.assertNotIn("style", question["source"])
            self.assertNotIn("suggestion", question)
        for game in self.library.games.values():
            styles.update(game.info["style"]["cases"])
        self.assertEqual(styles, set(STYLES))

    def test_source_selection_cannot_mix_accounts_or_repeat_old_record_ids(self):
        spec = json.loads(SPEC_PATH.read_text())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "spec.json"
            changed = json.loads(json.dumps(spec))
            changed["selections"][0]["playerId"] = "XZE4kPHS"
            path.write_text(json.dumps(changed))
            with patch("human_sources.SPEC_PATH", path), self.assertRaisesRegex(ValueError, "场次"):
                prepare()
            changed = json.loads(json.dumps(spec))
            changed["selections"].append(changed["selections"][0])
            path.write_text(json.dumps(changed))
            with patch("human_sources.SPEC_PATH", path), self.assertRaisesRegex(ValueError, "重复"):
                prepare()
        old = self.library.game("human-M2xCGQ2s")
        self.assertEqual((old.seat, old.info["referencePlayer"], len(old.decisions)), (1, "gaHB4QjF", 8))

    def test_http_replay_practice_persistence_and_readonly_load_guard(self):
        from serve_policy import make_handler
        with tempfile.TemporaryDirectory() as directory:
            store = GameStore(Path(directory) / "state.sqlite3")
            handler = make_handler(None, store=store, human_directory=DEFAULT_DIRECTORY)
            handler.log_message = lambda *args: None
            server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = "http://127.0.0.1:" + str(server.server_port)
            def call(path, payload=None):
                request = urllib.request.Request(base + path, data=None if payload is None else json.dumps(dict(rulesetId="mcr-botzone", **payload)).encode(), headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request) as response:
                    return json.load(response)
            try:
                catalog = call("/replays")
                self.assertEqual(catalog["humanCount"], 128)
                self.assertEqual(len(catalog["humanPlayers"]), 4)
                self.assertEqual(catalog["humanStyles"], STYLES)
                view = call("/replays/review?replayId=human-M2xCGQ2s&index=0&seat=1")["review"]
                self.assertEqual(view["observation"]["player"], 1)
                self.assertEqual(call("/coach/summary?gameId=human-M2xCGQ2s")["summary"]["total"], 8)
                question = call("/coach/question?gameId=human-M2xCGQ2s&index=0")["question"]
                answer = call("/coach/answer", dict(gameId=question["gameId"], index=0, action=question["observation"]["legalActions"][0]))
                self.assertEqual(call("/coach/question?gameId=human-M2xCGQ2s&index=0")["question"]["attempt"], answer["attempt"])
                with self.assertRaises(urllib.error.HTTPError) as error:
                    call("/game/load", dict(gameId=question["gameId"]))
                self.assertEqual(error.exception.code, 400)
                self.assertIsNone(call("/game")["game"])
                self.assertIsNone(store.get())
            finally:
                server.shutdown(); server.server_close(); thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
