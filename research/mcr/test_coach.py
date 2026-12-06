from copy import deepcopy
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from coach import CoachLibrary, action_key, explain, validate_ranking, hand_observation
from environment import make_wall
from game_store import GameStore
from local_game import LocalGame
from policies import make_policy


def finish_game(policies=None, model=None):
    game = LocalGame(make_wall(20261105), policies or [make_policy("shape", seat) for seat in range(4)], model or dict(name="shape-test"))
    while game.env.result is None:
        game.step(game.id, game.revision, game.hint(game.id, game.revision)["suggestion"])
    return game


class CoachingTests(unittest.TestCase):
    def test_study_validates_input_and_does_not_replace_current_game(self):
        tiles = [0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 27]
        observation = hand_observation(tiles, 13, 2, 1)
        self.assertEqual(observation["player"], 2)
        self.assertEqual(observation["roundWind"], 1)
        self.assertEqual(observation["drawnTile"], 27)
        for bad, index in ((tiles[:13], 0), ([0] * 14, 0), ([True] + tiles[1:], 0), (tiles, True), (tiles, 14)):
            with self.assertRaises(ValueError):
                hand_observation(bad, index)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "games.sqlite3"; store = GameStore(path)
            game = finish_game(); store.save(game.record()); before = store.get()
            def predict(observation):
                actions = observation["legalActions"]
                return actions[0], [dict(action=action, probability=1 / len(actions)) for action in actions]
            library = CoachLibrary(store, lambda _: game, predict, {"name": "fixture"})
            study = library.create_study(tiles, 13, 2, 1)
            self.assertTrue(study["feedback"]["facts"])
            study_id = study["studyId"]
            self.assertIsNone(library.study(study_id)["feedback"])
            self.assertNotIn("suggestion", library.study(study_id))
            action = study["observation"]["legalActions"][0]
            feedback = library.answer_study(study_id, action)
            self.assertEqual(feedback["coaching"]["comparison"]["status"], "match")
            recovered = CoachLibrary(GameStore(path), lambda _: game, predict, {"name": "fixture"})
            self.assertEqual(recovered.study(study_id)["feedback"], feedback["coaching"])
            self.assertEqual(store.list_coach_studies()[0]["attempt"]["attempts"], 1)
            self.assertEqual(store.get(), before)
            self.assertNotIn("image", json.dumps(store.get_coach_study(study_id)))

    def test_visible_facts_do_not_depend_on_hidden_hands_wall_or_result(self):
        game = LocalGame(make_wall(20261105), [make_policy("shape", seat) for seat in range(4)], {})
        observation = game.env.observation(0)
        suggestion = observation["legalActions"][0]
        before = explain(observation, suggestion)
        altered = dict(observation, hands=[[4] * 34] * 4, wall=list(range(136)), result=dict(winner=3, scores=[100, -100, 0, 0]))
        self.assertEqual(explain(altered, suggestion), before)
        self.assertTrue(before["facts"])
        self.assertNotIn("胜率", " ".join(before["facts"]))

    def test_ranking_validation_and_close_choices_are_not_graded_as_errors(self):
        game = LocalGame(make_wall(20261105), [make_policy("shape", seat) for seat in range(4)], {})
        observation = game.env.observation(0)
        first, second = observation["legalActions"][:2]
        observation["legalActions"] = [first, second]
        ranking = [dict(action=first, probability=.52), dict(action=second, probability=.48)]
        coached = explain(observation, first, ranking, second)
        self.assertEqual(coached["comparison"]["status"], "close")
        self.assertEqual(coached["comparison"]["actualProbability"], .48)
        for bad in ([ranking[0]], [ranking[0], ranking[0]], [dict(action=first, probability=float("nan")), ranking[1]],
                    [dict(action=first, probability=.1), dict(action=second, probability=.9)]):
            with self.assertRaises(ValueError):
                validate_ranking(observation, bad, first)

    def test_training_hides_answer_and_persists_progress_without_changing_game(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "games.sqlite3"
            store = GameStore(path)
            game = finish_game()
            store.save(game.record())
            before = store.get()
            library = CoachLibrary(store, lambda game_id: game)
            summary = library.summary(game.id)
            self.assertEqual(summary["focusCount"], len(summary["training"]))
            self.assertTrue(all(card["focus"]["isFocus"] for card in summary["questions"][:summary["focusCount"]]))
            self.assertTrue(summary["focusCount"])
            self.assertEqual(summary["different"], 0)
            index = summary["questions"][0]["index"]
            question = library.question(game.id, index)
            self.assertIsNone(question["feedback"])
            self.assertIsNone(question["attempt"])
            for key in ("suggestion", "analysis", "coaching", "actualAction", "wall", "reveal", "focus", "benchmark"):
                self.assertNotIn(key, question)
            self.assertTrue(question["topic"])
            for task in question["exercises"]:
                self.assertEqual(set(task), {"code", "topic", "prompt"})
            self.assertIsNone(question["observation"]["result"])
            expected = game.review(index)["suggestion"]
            with self.assertRaises(ValueError):
                library.answer(game.id, index, dict(type="discard", tile=True))
            feedback = library.answer(game.id, index, expected)
            self.assertEqual(feedback["coaching"]["comparison"]["status"], "match")
            self.assertEqual(feedback["attempt"]["attempts"], 1)
            self.assertEqual(feedback["attempt"]["assessment"], feedback["coaching"]["focus"])
            recovered = CoachLibrary(GameStore(path), lambda game_id: game)
            self.assertEqual(recovered.question(game.id, index)["attempt"], feedback["attempt"])
            self.assertEqual(recovered.question(game.id, index)["feedback"], feedback["coaching"])
            self.assertEqual(recovered.summary(game.id)["practiced"], 1)
            self.assertEqual(recovered.summary(game.id)["focusPracticed"], 1)
            self.assertEqual(recovered.answer(game.id, index, expected)["attempt"]["attempts"], 2)
            legacy = store.save_coach_attempt(game.id, str(index), expected, "match")
            self.assertNotIn("assessment", legacy)
            legacy_question = recovered.question(game.id, index)
            self.assertEqual(legacy_question["attempt"], legacy)
            self.assertTrue(legacy_question["feedback"]["focus"])
            self.assertEqual(store.get(), before)
            with self.assertRaises(ValueError):
                recovered.question(game.id, True)

    def test_live_games_cannot_be_used_to_read_future_training(self):
        game = LocalGame(make_wall(20261105), [make_policy("shape", seat) for seat in range(4)], {})
        library = CoachLibrary(None, lambda game_id: game)
        with self.assertRaises(ValueError):
            library.summary(game.id)
        with self.assertRaises(ValueError):
            library.question(game.id, 0)


@unittest.skipUnless(os.environ.get("TINGJING_IJCAI_DIR"), "set TINGJING_IJCAI_DIR for coaching HTTP tests")
class CoachingHttpTests(unittest.TestCase):
    def test_real_probabilities_old_record_fallback_and_answer_http(self):
        from ijcai_policy import IJCAIPolicy, load_bundle
        from serve_policy import make_handler
        directory = Path(os.environ["TINGJING_IJCAI_DIR"])
        bundle = load_bundle(str(directory.resolve()))
        game = finish_game([IJCAIPolicy(directory) for _ in range(4)], bundle[2])
        self.assertTrue(game.decisions[0]["analysis"])
        view = game.review(0)
        validate_ranking(view["observation"], view["analysis"], view["suggestion"])
        legacy = deepcopy(game.record())
        for decision in legacy["decisions"]:
            del decision["analysis"]
        restored = LocalGame.restore(legacy, [IJCAIPolicy(directory) for _ in range(4)], bundle[2])
        self.assertEqual(restored.review(0)["coaching"]["candidates"], [])
        self.assertTrue(restored.review(0)["coaching"]["facts"])
        self.assertTrue(restored.review(0)["coaching"]["efficiency"]["discards"])
        with tempfile.TemporaryDirectory() as temp:
            store = GameStore(Path(temp) / "games.sqlite3")
            store.save(game.record())
            handler = make_handler(bundle, directory, store)
            handler.log_message = lambda *args: None
            server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = "http://127.0.0.1:" + str(server.server_port)
            try:
                with urllib.request.urlopen(base + "/coach/question?gameId=" + game.id + "&index=0") as response:
                    question = json.load(response)["question"]
                self.assertIsNone(question["feedback"])
                payload = dict(rulesetId="mcr-botzone", gameId=game.id, index=0, action=view["suggestion"])
                request = urllib.request.Request(base + "/coach/answer", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request) as response:
                    feedback = json.load(response)
                self.assertEqual(feedback["coaching"]["comparison"]["status"], "match")
                self.assertEqual(len(feedback["coaching"]["candidates"]), len(view["observation"]["legalActions"]))
                self.assertEqual(feedback["coaching"]["efficiency"], view["coaching"]["efficiency"])
                self.assertEqual(store.get()[0], json.loads(json.dumps(game.record())))
                study_request = dict(rulesetId="mcr-botzone", tiles=[0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 27], drawnIndex=13, seatWind=1, roundWind=2)
                request = urllib.request.Request(base + "/coach/hand", data=json.dumps(study_request).encode(), headers={"Content-Type": "application/json"})
                with urllib.request.urlopen(request) as response:
                    study = json.load(response)["study"]
                self.assertTrue(study["feedback"]["candidates"])
                self.assertTrue(study["feedback"]["efficiency"]["discards"])
                self.assertEqual(study["observation"]["player"], 1)
                self.assertEqual(store.get()[0], json.loads(json.dumps(game.record())))
                study_request["image"] = "not-accepted"
                request.data = json.dumps(study_request).encode()
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(request)
                self.assertEqual(error.exception.code, 400)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
