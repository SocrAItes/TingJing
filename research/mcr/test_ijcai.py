from http.server import ThreadingHTTPServer
import json
from copy import deepcopy
import os
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

try:
    import numpy as np
except ImportError:
    np = None


@unittest.skipIf(np is None, "install requirements-learning.txt for IJCAI adapter tests")
class ActionEncodingTests(unittest.TestCase):
    def test_profiles_use_distinct_weights_and_keep_original_ensemble(self):
        from ijcai_policy import NEW_GAME_PROFILES, predict

        class Model:
            def __init__(self, favorite):
                self.favorite = favorite
                self.calls = 0

            def logits(self, features, mask):
                self.calls += 1
                values = np.zeros(235)
                values[self.favorite + 2] = 2
                return values

        class Agent:
            def _obs(self):
                return dict(observation=np.zeros((38, 4, 9)))

        models = [Model(tile) for tile in range(3)]
        bundle = (None, models, None)
        actions = [dict(type="discard", tile=tile) for tile in range(3)]
        observation = dict(player=0, discards=[[], [], [], []], melds=[[], [], [], []], remainingWallCounts=[21] * 4)
        for index, profile in enumerate(NEW_GAME_PROFILES[1:]):
            result = predict(bundle, Agent(), actions, profile=profile, observation=observation)
            self.assertEqual(result["action"], actions[index])
            self.assertEqual([model.calls for model in models], [int(i <= index) for i in range(3)])
        for model in models:
            model.calls = 0
        default = predict(bundle, Agent(), actions)
        self.assertEqual([model.calls for model in models], [1, 1, 1])
        self.assertAlmostEqual(default["probability"], 1 / 3)
        with self.assertRaises(ValueError):
            predict(bundle, Agent(), actions, profile="unknown")

    def test_style_preferences_change_choices_without_using_hidden_information(self):
        from ijcai_policy import predict, style_biases

        class Agent:
            def _obs(self):
                return dict(observation=np.zeros((38, 4, 9)))

        class Model:
            def logits(self, features, mask):
                values = np.zeros(235)
                values[0] = .2  # A slight model preference to pass.
                return values

        bundle = (None, [Model(), Model(), Model()], None)
        observation = dict(player=0, discards=[[], [], [], []], melds=[[], [], [], []], remainingWallCounts=[21] * 4)
        actions = [dict(type="pass"), dict(type="pong", tile=0)]
        self.assertEqual(predict(bundle, Agent(), actions, profile="balanced-s0-v1")["action"], actions[0])
        self.assertEqual(predict(bundle, Agent(), actions, profile="attacking-s1-v1")["action"], actions[1])
        self.assertEqual(predict(bundle, Agent(), actions, profile="careful-s2-v1", observation=observation)["action"], actions[0])
        discards = [dict(type="discard", tile=0), dict(type="discard", tile=1)]
        late = deepcopy(observation)
        late.update(remainingWallCounts=[2] * 4, discards=[[], [1], [1], [1]])
        early_bias = style_biases("careful-s2-v1", dict(late, remainingWallCounts=[21] * 4), discards)
        late_bias = style_biases("careful-s2-v1", late, discards)
        self.assertGreater(late_bias[1], early_bias[1])
        self.assertEqual(predict(bundle, Agent(), discards, profile="careful-s2-v1", observation=late)["action"], discards[1])
        privileged = dict(late, wall=list(range(136)), hands=[[4] * 34] * 4, result=dict(winner=3))
        np.testing.assert_array_equal(late_bias, style_biases("careful-s2-v1", privileged, discards))
        for profile in ("balanced-s0-v1", "attacking-s1-v1", "careful-s2-v1"):
            actions = [dict(type="pass"), dict(type="hu")]
            self.assertEqual(predict(bundle, Agent(), actions, profile=profile, observation=late)["action"], actions[1])

    def test_all_235_actions_are_distinct_and_suits_are_mapped(self):
        from ijcai_policy import action_id, OFFSETS
        ids = [action_id(dict(type="pass")), action_id(dict(type="hu"))]
        for kind in OFFSETS:
            ids += [action_id(dict(type=kind, tile=tile)) for tile in range(34)]
        for suit in range(3):
            for start in range(7):
                tiles = [suit * 9 + start + offset for offset in range(3)]
                ids += [action_id(dict(type="chow", tiles=tiles), pending) for pending in tiles]
        self.assertEqual(sorted(ids), list(range(235)))
        self.assertEqual(action_id(dict(type="discard", tile=9)), 20)  # B1, not T1.
        self.assertEqual(action_id(dict(type="discard", tile=18)), 11)
        with self.assertRaises(ValueError):
            action_id(dict(type="chow", tiles=[8, 9, 10]), 9)

    def test_missing_bundle_never_falls_back_to_another_strategy(self):
        from fetch_ijcai import verify
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(ValueError):
                verify(directory)


@unittest.skipUnless(np is not None and os.environ.get("TINGJING_IJCAI_DIR"),
                     "set TINGJING_IJCAI_DIR for real pretrained strategy tests")
class PretrainedStrategyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from ijcai_policy import load_bundle
        cls.directory = str(Path(os.environ["TINGJING_IJCAI_DIR"]).resolve())
        cls.bundle = load_bundle(cls.directory)

    def test_three_models_load_and_stateful_matches_full_history_inference(self):
        from environment import MahjongEnvironment, make_wall
        from ijcai_policy import IJCAIPolicy, predict_requests
        self.assertEqual([model.blocks for model in self.bundle[1]], [40, 40, 40])
        env = MahjongEnvironment(make_wall(20261104))
        policy = IJCAIPolicy(self.directory)
        observation = env.observation(0)
        choice = policy(observation)
        repeated = predict_requests(self.bundle, 0, policy.requests, observation["legalActions"])
        self.assertEqual(choice, repeated["action"])
        self.assertEqual(policy(observation), choice)
        self.assertIn(choice, env.legal_actions(0))

    def test_upstream_history_embedding_update_timing_is_preserved(self):
        from environment import MahjongEnvironment, make_wall
        from ijcai_policy import IJCAIPolicy
        env = MahjongEnvironment(make_wall(20261104))
        tile = next(action["tile"] for action in env.legal_actions(0) if action["type"] == "discard")
        env.step({0: dict(type="discard", tile=tile)})
        policy = IJCAIPolicy(self.directory)
        policy(env.observation(1))
        self.assertEqual(float(policy.agent.obs[6:22].sum()), 0)
        self.assertEqual(len(policy.agent.history[3]), 1)
        env.step({seat: dict(type="pass") for seat in env.players_to_act})
        policy(env.observation(1))
        self.assertEqual(float(policy.agent.obs[6:22].sum()), 1)

    def test_complete_game_and_replay_with_the_pretrained_policy(self):
        from arena import run_game, replay_game
        from environment import make_wall
        from policies import make_policy, policy_provenance
        wall = make_wall(20261118)
        policies = [make_policy("ijcai:" + self.directory, 0)] + [make_policy("shape", seat) for seat in (1, 2, 3)]
        game = run_game(wall, policies)
        self.assertEqual(sum(game["result"]["scores"]), 0)
        self.assertEqual(replay_game(wall, game["actions"]), game["result"])
        self.assertEqual(policy_provenance("ijcai:" + self.directory)["name"], "kdens3")

    def test_local_http_health_prediction_and_wrong_rules_rejection(self):
        from environment import MahjongEnvironment, make_wall
        from ijcai_policy import IJCAIPolicy
        from serve_policy import make_handler
        handler = make_handler(self.bundle)
        handler.log_message = lambda *args: None
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = "http://127.0.0.1:" + str(server.server_port)
            with urllib.request.urlopen(base + "/health") as response:
                self.assertEqual(json.load(response)["status"], "ready")
            env = MahjongEnvironment(make_wall(20261104))
            policy = IJCAIPolicy(self.directory)
            expected = policy(env.observation(0))
            payload = dict(rulesetId="mcr-botzone", seatWind=0, requests=policy.requests,
                           legalActions=env.legal_actions(0))
            request = urllib.request.Request(base + "/predict", data=json.dumps(payload).encode(),
                                             headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(request) as response:
                self.assertEqual(json.load(response)["action"], expected)
            payload["rulesetId"] = "guangdong-beta"
            request.data = json.dumps(payload).encode()
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request)
            self.assertEqual(error.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
