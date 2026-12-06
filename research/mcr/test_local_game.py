from collections import Counter
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

from arena import replay_game
from environment import MahjongEnvironment, make_wall
from game_store import GameStore
from local_game import LocalGame, StaleGame
from policies import make_policy


def shape_game(wall=None):
    return LocalGame(wall or make_wall(20261104), [make_policy("shape", seat) for seat in range(4)],
                     dict(name="shape-test"))


def kong_wall():
    tail = [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    remaining = list((Counter({tile: 4 for tile in range(34)}) - Counter(tail)).elements())
    return remaining[:20] + tail + remaining[20:]


class LocalGameTests(unittest.TestCase):
    def test_private_snapshot_and_no_replay_before_game_over(self):
        game = shape_game()
        state = game.snapshot()
        self.assertIsNone(state["suggestion"])
        self.assertEqual(state["observation"], game.env.observation(0))
        self.assertEqual(sum(state["observation"]["concealedHand"]), 14)
        self.assertNotIn("wall", state)
        self.assertNotIn("seed", state)
        self.assertNotIn("hands", state["observation"])
        self.assertIsNone(state["reveal"])
        with self.assertRaises(ValueError):
            game.replay(game.id)

    def test_illegal_duplicate_and_cross_game_moves_do_not_advance(self):
        game = shape_game()
        before = game.snapshot()
        with self.assertRaises(ValueError):
            game.step(game.id, game.revision, dict(type="discard", tile=True))
        self.assertEqual(before, game.snapshot())
        with self.assertRaises(StaleGame):
            game.step("another-game", game.revision, dict(type="pass"))
        with self.assertRaises(StaleGame):
            game.hint(game.id, True)
        choice = game.hint(game.id, game.revision)["suggestion"]
        old_revision = game.revision
        game.step(game.id, old_revision, choice)
        after = game.snapshot()
        with self.assertRaises(StaleGame):
            game.step(game.id, old_revision, choice)
        self.assertEqual(after, game.snapshot())

    def test_actual_concealed_kong_replaces_hint_for_private_history(self):
        game = shape_game(kong_wall())
        suggestion = game.hint(game.id, game.revision)["suggestion"]
        self.assertNotEqual(suggestion["type"], "concealedKong")
        game.step(game.id, game.revision, dict(type="concealedKong", tile=0))
        self.assertEqual(game.policies[0].last_action, dict(type="concealedKong", tile=0))
        self.assertEqual(game.snapshot()["observation"]["melds"][0][0]["kongType"], "concealed")

    def test_hints_are_cached_and_full_game_replays_exactly(self):
        game = shape_game()
        human_moves = 0
        while game.env.result is None:
            first = game.hint(game.id, game.revision)
            self.assertEqual(first, game.hint(game.id, game.revision))
            game.step(game.id, game.revision, first["suggestion"])
            human_moves += 1
            self.assertLess(human_moves, 150)
        replay = game.replay(game.id)
        self.assertEqual(replay_game(replay["wall"], replay["actions"], replay["roundWind"]), replay["result"])
        self.assertEqual(sum(replay["result"]["scores"]), 0)
        self.assertEqual(game.snapshot()["reveal"]["hands"], game.env.hands)
        self.assertEqual(game.snapshot()["reveal"]["melds"], game.env.melds)
        game.snapshot()["reveal"]["hands"][1].clear()
        self.assertEqual(len(game.env.hands[1]), 34)
        with self.assertRaises(ValueError):
            game.step(game.id, game.revision, dict(type="pass"))

    def test_presentation_frames_match_replay_and_never_reveal_live_hands(self):
        game = shape_game()
        while game.env.result is None:
            action = game.hint(game.id, game.revision)["suggestion"]
            frames = []
            state = game.step(game.id, game.revision, action, frames)
            self.assertEqual(frames[-1], state)
            self.assertEqual([f["revision"] for f in frames], sorted(set(f["revision"] for f in frames)))
            for frame in frames:
                env = MahjongEnvironment(game.env.initial_wall)
                for moves in game.actions[:frame["revision"]]:
                    env.step(moves)
                self.assertEqual(frame["observation"], env.observation(0))
                self.assertNotIn("wall", frame)
                if env.result:
                    self.assertEqual(frame["reveal"]["hands"], env.hands)
                else:
                    self.assertIsNone(frame["reveal"])
            if game.env.result is None:
                record = game.record()
                restored = LocalGame.restore(record, [make_policy("shape", seat) for seat in range(4)], game.model)
                self.assertEqual(restored.snapshot(), game.snapshot())

    def test_illegal_hint_is_rejected_before_it_is_shown(self):
        game = shape_game()
        missing = next(tile for tile, count in enumerate(game.env.hands[0]) if not count)
        game.policies[0] = lambda observation: dict(type="discard", tile=missing)
        with self.assertRaisesRegex(ValueError, "合法动作"):
            game.hint(game.id, game.revision)
        self.assertIsNone(game.snapshot()["suggestion"])


class StoreAndReviewTests(unittest.TestCase):
    def restore(self, record):
        return LocalGame.restore(json.loads(json.dumps(record)), [make_policy("shape", seat) for seat in range(4)],
                                 dict(name="shape-test"))

    def test_sqlite_restart_restores_exact_decision_and_keeps_previous_games(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "games.sqlite3"
            store = GameStore(path)
            game = shape_game()
            choice = game.hint(game.id, game.revision)["suggestion"]
            game.step(game.id, game.revision, choice)
            game.hint(game.id, game.revision)
            store.save(game.record())
            reopened = GameStore(path)
            restored = self.restore(reopened.get()[0])
            self.assertEqual(restored.snapshot(), game.snapshot())
            second = shape_game(make_wall(20261105))
            reopened.save(second.record())
            self.assertEqual(len(reopened.list_games()), 2)
            self.assertEqual(reopened.get(game.id)[0], json.loads(json.dumps(game.record())))

    def test_incomplete_review_and_damaged_or_changed_model_are_rejected(self):
        game = shape_game()
        with self.assertRaises(ValueError):
            game.review(0)
        for key, value in (("recordVersion", True), ("engineVersion", "unknown"),
                           ("model", dict(name="different")), ("result", dict(scores=[1, 2, 3, 4]))):
            record = game.record()
            record[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.restore(record)

    def test_review_reconstructs_each_original_private_decision(self):
        game = shape_game()
        observations = []
        while game.env.result is None:
            observations.append(game.env.observation(0))
            choice = game.hint(game.id, game.revision)["suggestion"]
            game.step(game.id, game.revision, choice)
        restored = self.restore(game.record())
        for index, observation in enumerate(observations):
            review = restored.review(index)
            self.assertEqual(review["observation"], observation)
            self.assertIn(review["actualAction"], observation["legalActions"])
            self.assertIn(review["suggestion"], observation["legalActions"])
            self.assertNotIn("wall", review)
            self.assertIsNone(review["reveal"])
        final = restored.review(len(observations))
        self.assertEqual(final["observation"]["result"], game.env.result)
        self.assertEqual(final["reveal"]["hands"], game.env.hands)
        with self.assertRaises(ValueError):
            restored.review(-1)
        with self.assertRaises(ValueError):
            restored.review(True)

    def test_sqlite_failure_rolls_back_record_and_current_pointer(self):
        with tempfile.TemporaryDirectory() as directory:
            store = GameStore(Path(directory) / "games.sqlite3")
            first, second = shape_game(), shape_game()
            store.save(first.record())
            with sqlite3.connect(str(store.path)) as db:
                db.execute("CREATE TRIGGER fail_pointer BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'disk failure'); END")
                db.execute("CREATE TRIGGER fail_pointer_insert BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'disk failure'); END")
            with self.assertRaises(sqlite3.Error):
                store.save(second.record())
            self.assertEqual(store.get()[0]["gameId"], first.id)
            self.assertEqual(len(store.list_games()), 1)


@unittest.skipUnless(os.environ.get("TINGJING_IJCAI_DIR"), "set TINGJING_IJCAI_DIR for deployed table tests")
class PretrainedTableTests(unittest.TestCase):
    def test_mixed_roster_completes_restores_and_rejects_a_changed_roster(self):
        from ijcai_policy import IJCAIPolicy, NEW_GAME_PROFILES
        factory = lambda: [IJCAIPolicy(self.directory, profile) for profile in NEW_GAME_PROFILES]
        game = LocalGame(kong_wall(), factory(), self.bundle[2])
        self.assertEqual([player["id"] for player in game.snapshot()["players"]], list(NEW_GAME_PROFILES))
        self.assertEqual(len({next(iter(player["weights"].values())) for player in game.snapshot()["players"][1:]}), 3)
        game.hint(game.id, game.revision)
        game.step(game.id, game.revision, dict(type="concealedKong", tile=0))
        game.hint(game.id, game.revision)
        restored = LocalGame.restore(json.loads(json.dumps(game.record())), factory(), self.bundle[2])
        self.assertEqual(restored.snapshot(), game.snapshot())
        with self.assertRaisesRegex(ValueError, "阵容"):
            LocalGame.restore(game.record(), [IJCAIPolicy(self.directory) for _ in range(4)], self.bundle[2])
        while game.env.result is None:
            action = game.hint(game.id, game.revision)["suggestion"]
            self.assertEqual(action, restored.hint(restored.id, restored.revision)["suggestion"])
            self.assertEqual(game.step(game.id, game.revision, action), restored.step(restored.id, restored.revision, action))
        replay = game.replay(game.id)
        self.assertEqual(replay_game(replay["wall"], replay["actions"]), game.env.result)
        self.assertEqual([policy["profile"]["id"] for policy in replay["policies"][1:]], list(NEW_GAME_PROFILES[1:]))
        self.assertEqual(game.review(0)["players"], game.snapshot()["players"])

    def test_legacy_records_keep_four_original_ensemble_policies(self):
        from ijcai_policy import IJCAIPolicy, NEW_GAME_PROFILES
        factory = lambda: [IJCAIPolicy(self.directory) for _ in range(4)]
        game = LocalGame(make_wall(20261104), factory(), self.bundle[2])
        game.step(game.id, game.revision, game.hint(game.id, game.revision)["suggestion"])
        record = game.record()
        del record["policyProfiles"]
        restored = LocalGame.restore(record, factory(), self.bundle[2])
        self.assertEqual(restored.snapshot(), game.snapshot())
        with self.assertRaisesRegex(ValueError, "阵容"):
            LocalGame.restore(record, [IJCAIPolicy(self.directory, profile) for profile in NEW_GAME_PROFILES], self.bundle[2])

    @classmethod
    def setUpClass(cls):
        from ijcai_policy import load_bundle
        cls.directory = str(Path(os.environ["TINGJING_IJCAI_DIR"]).resolve())
        cls.bundle = load_bundle(cls.directory)

    def test_real_pretrained_table_accepts_alternative_kong_and_completes(self):
        from ijcai_policy import IJCAIPolicy
        game = LocalGame(kong_wall(), [IJCAIPolicy(self.directory) for _ in range(4)], self.bundle[2])
        game.hint(game.id, game.revision)
        game.step(game.id, game.revision, dict(type="concealedKong", tile=0))
        game.hint(game.id, game.revision)  # Requires the actual kong tile to sync.
        while game.env.result is None:
            choice = game.hint(game.id, game.revision)["suggestion"]
            game.step(game.id, game.revision, choice)
        replay = game.replay(game.id)
        self.assertEqual(replay_game(replay["wall"], replay["actions"]), game.env.result)

    def test_http_page_table_hint_stale_move_and_wrong_origin(self):
        from serve_policy import make_handler
        handler = make_handler(self.bundle, self.directory)
        handler.log_message = lambda *args: None
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = "http://127.0.0.1:" + str(server.server_port)

        def request(path, payload=None, origin=None):
            headers = {"Content-Type": "application/json"}
            if origin:
                headers["Origin"] = origin
            data = None if payload is None else json.dumps(dict(rulesetId="mcr-botzone", **payload)).encode()
            with urllib.request.urlopen(urllib.request.Request(base + path, data=data, headers=headers)) as response:
                return json.load(response)

        try:
            with urllib.request.urlopen(base + "/play") as response:
                html = response.read().decode()
                self.assertLess(html.index('id="log-heading"'), html.index('id="advice-heading"'))
            self.assertIsNone(request("/game")["game"])
            state = request("/game/new", {})["game"]
            self.assertEqual([player["name"] for player in state["players"]][1:], ["均衡 · S0", "进攻 · S1", "谨慎 · S2"])
            version = dict(gameId=state["gameId"], revision=state["revision"])
            hint = request("/game/hint", version)["game"]["suggestion"]
            with self.assertRaises(urllib.error.HTTPError) as error:
                request("/game/hint", version, "https://unrelated.example")
            self.assertEqual(error.exception.code, 400)
            response = request("/game/action", dict(version, action=hint))
            after = response["game"]
            self.assertEqual(response["frames"][-1]["revision"], after["revision"])
            self.assertTrue(all(frame["reveal"] is None for frame in response["frames"] if not frame["observation"]["result"]))
            self.assertGreater(after["revision"], state["revision"])
            with self.assertRaises(urllib.error.HTTPError) as error:
                request("/game/action", dict(version, action=hint))
            self.assertEqual(error.exception.code, 409)
            self.assertEqual(request("/game")["game"], after)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_restoring_real_model_preserves_kong_history_and_next_choices(self):
        import numpy as np
        from ijcai_policy import IJCAIPolicy
        factory = lambda: [IJCAIPolicy(self.directory) for _ in range(4)]
        game = LocalGame(kong_wall(), factory(), self.bundle[2])
        game.hint(game.id, game.revision)
        game.step(game.id, game.revision, dict(type="concealedKong", tile=0))
        game.hint(game.id, game.revision)
        restored = LocalGame.restore(json.loads(json.dumps(game.record())), factory(), self.bundle[2])
        self.assertEqual(game.snapshot(), restored.snapshot())
        for original, recovered in zip(game.policies, restored.policies):
            self.assertEqual(original.requests, recovered.requests)
            if original.agent is not None:
                np.testing.assert_array_equal(original.agent._obs()["observation"], recovered.agent._obs()["observation"])
        for _ in range(4):
            if game.env.result is not None:
                break
            action = game.hint(game.id, game.revision)["suggestion"]
            self.assertEqual(action, restored.hint(restored.id, restored.revision)["suggestion"])
            self.assertEqual(game.step(game.id, game.revision, action), restored.step(restored.id, restored.revision, action))

    def test_http_restart_save_failure_rollback_and_archive_resume(self):
        from serve_policy import make_handler
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "games.sqlite3"
            store = GameStore(path)

            def start():
                handler = make_handler(self.bundle, self.directory, GameStore(path))
                handler.log_message = lambda *args: None
                server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                return server, thread, "http://127.0.0.1:" + str(server.server_port)

            def stop(server, thread):
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)

            def request(base, path, payload=None):
                data = None if payload is None else json.dumps(dict(rulesetId="mcr-botzone", **payload)).encode()
                with urllib.request.urlopen(urllib.request.Request(base + path, data=data,
                                            headers={"Content-Type": "application/json"})) as response:
                    return json.load(response)

            server, thread, base = start()
            try:
                game = request(base, "/game/new", {})["game"]
                version = dict(gameId=game["gameId"], revision=game["revision"])
                before = request(base, "/game/hint", version)["game"]
                with patch.object(GameStore, "save", side_effect=sqlite3.OperationalError("disk full")):
                    with self.assertRaises(urllib.error.HTTPError) as error:
                        request(base, "/game/action", dict(version, action=before["suggestion"]))
                    self.assertEqual(error.exception.code, 503)
                self.assertEqual(request(base, "/game")["game"], before)
                game = request(base, "/game/action", dict(version, action=before["suggestion"]))["game"]
            finally:
                stop(server, thread)
            server, thread, base = start()
            try:
                self.assertEqual(request(base, "/game")["game"], game)
                self.assertEqual([player["id"] for player in game["players"]][1:],
                                 ["balanced-s0-v1", "attacking-s1-v1", "careful-s2-v1"])
                request(base, "/game/new", {})
                self.assertEqual(len(request(base, "/games")["games"]), 2)
                resumed = request(base, "/game/load", dict(gameId=game["gameId"]))["game"]
                self.assertEqual(resumed["gameId"], game["gameId"])
                self.assertEqual(resumed["observation"], game["observation"])
                with self.assertRaises(urllib.error.HTTPError) as error:
                    request(base, "/game/review?gameId=" + game["gameId"])
                self.assertEqual(error.exception.code, 400)
                self.assertNotIn("wall", json.dumps(request(base, "/games")))
            finally:
                stop(server, thread)


if __name__ == "__main__":
    unittest.main()
