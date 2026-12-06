from copy import deepcopy
import json
import unittest

from coach import explain, hand_observation
from efficiency import analyze
from review_focus import assess, exercise, priority_key


class ReviewFocusTests(unittest.TestCase):
    def setUp(self):
        self.obs = hand_observation([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 33], 13)

    def test_model_agreement_does_not_hide_shanten_tradeoff(self):
        action = dict(type="discard", tile=0)
        coach = explain(self.obs, action, actual=action)
        self.assertEqual(coach["comparison"]["status"], "match")
        issue = next(item for item in coach["focus"]["issues"] if item["code"] == "shanten")
        self.assertEqual(issue["evidence"], dict(selected=1, minimum=0, gap=1))
        self.assertTrue(coach["focus"]["isFocus"])

    def test_model_disagreement_does_not_make_an_efficient_choice_a_focus(self):
        coach = explain(self.obs, dict(type="discard", tile=0), actual=dict(type="discard", tile=33))
        self.assertEqual(coach["comparison"]["status"], "different")
        self.assertFalse(coach["focus"]["isFocus"])
        cards = [dict(index=0, focus=coach["focus"], status="different"),
                 dict(index=1, focus=explain(self.obs, dict(type="discard", tile=0), actual=dict(type="discard", tile=0))["focus"], status="match")]
        self.assertEqual(sorted(cards, key=priority_key)[0]["index"], 1)

    def test_same_shanten_effective_draw_gap(self):
        data = analyze(self.obs)
        focus = assess(data, dict(type="discard", tile=1))
        issue = next(item for item in focus["issues"] if item["code"] == "ukeire")
        self.assertEqual(issue["evidence"], dict(selected=9, best=16, gap=7, shanten=1))

    def test_shape_ready_but_below_eight_is_a_fan_tradeoff_not_shanten_loss(self):
        obs = hand_observation([1, 2, 3, 5, 7, 15, 16, 17, 5, 6, 7, 11, 11, 33], 13)
        data = analyze(obs)
        # Isolate a position whose ready alternatives all lack ordinary eight-fan waits.
        for item in data["discards"]:
            if item["shanten"] == 0:
                item["selfDrawCount"] = item["discardCount"] = 0
        higher = next(item for item in data["discards"] if item["shanten"] > 0)
        focus = assess(data, higher["action"])
        self.assertNotIn("shanten", [item["code"] for item in focus["issues"]])
        self.assertIn("eight-fan", [item["code"] for item in focus["issues"]])
        for item in data["discards"]:
            if item["shanten"] == 0:
                item["effectiveCount"] = 0
        focus = assess(data, higher["action"])
        self.assertNotIn("shanten", [item["code"] for item in focus["issues"]])
        self.assertIn("dead-wait", [item["code"] for item in focus["issues"]])

    def test_ukeire_threshold_requires_both_four_tiles_and_a_quarter(self):
        def metric(tile, count):
            return dict(action=dict(type="discard", tile=tile), shanten=1, effectiveCount=count)
        for chosen, expected in ((17, False), (16, False), (15, True)):
            data = dict(discards=[metric(0, 20), metric(1, chosen)], currentHuAllowed=False)
            codes = [item["code"] for item in assess(data, dict(type="discard", tile=1))["issues"]]
            self.assertEqual("ukeire" in codes, expected)

    def test_self_draw_and_ron_boundary_generates_an_eight_fan_exercise(self):
        obs = hand_observation([1, 2, 3, 5, 7, 15, 16, 17, 5, 6, 7, 11, 11, 33], 13)
        focus = assess(analyze(obs), dict(type="discard", tile=33))
        self.assertEqual(exercise(focus)["code"], "eight-fan")
        issue = next(item for item in focus["issues"] if item["code"] == "eight-fan")
        self.assertEqual(issue["evidence"], dict(selfDraw=3, discard=0))
        self.assertNotIn("7番", exercise(focus)["prompt"])

    def test_dead_wait_is_not_graded_as_an_eight_fan_deficit(self):
        obs = hand_observation([0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 27], 13)
        obs["discards"][1] = [27, 27]
        focus = assess(analyze(obs), dict(type="discard", tile=27))
        codes = [item["code"] for item in focus["issues"]]
        self.assertIn("dead-wait", codes)
        self.assertNotIn("eight-fan", codes)

    def test_eight_fan_wait_tradeoff_keeps_self_draw_and_ron_separate(self):
        def metric(tile, self_draw, ron):
            return dict(action=dict(type="discard", tile=tile), shanten=0, effectiveCount=8,
                        selfDrawCount=self_draw, discardCount=ron,
                        waits=[dict(unseen=3, selfDraw=dict(legal=True), discard=dict(legal=False))])
        selected = metric(0, 6, 2)
        data = dict(discards=[selected, metric(1, 3, 5)], currentHuAllowed=False)
        self.assertEqual(assess(data, selected["action"])["priority"], 2)
        self.assertNotIn("alternativeDiscard", assess(data, selected["action"])["issues"][0]["evidence"])
        data["discards"].append(metric(2, 7, 3))
        focus = assess(data, selected["action"])
        self.assertEqual(focus["priority"], 3)
        self.assertEqual(focus["issues"][0]["evidence"]["alternativeDiscard"], 3)

    def test_current_legal_hu_and_unquantified_responses(self):
        data = dict(discards=[], standing=None, currentHuAllowed=True)
        self.assertEqual(exercise(assess(data, dict(type="pass")))["code"], "win-opportunity")
        self.assertFalse(assess(data, dict(type="hu"))["isFocus"])
        data["currentHuAllowed"] = False
        self.assertFalse(assess(data, dict(type="pong", tile=0))["isFocus"])

    def test_exercise_hints_and_assessment_ignore_outcome_and_hidden_state(self):
        action = dict(type="discard", tile=1)
        before = explain(self.obs, action, actual=action)
        obs = deepcopy(self.obs); obs.update(wall=[4] * 136, hands=[[4] * 34] * 4, result={"scores": [100, 0, 0, -100]})
        self.assertEqual(explain(obs, action, actual=action)["focus"], before["focus"])
        focus = deepcopy(before["focus"])
        focus["issues"][0].update(reason="SECRET_ORIGINAL_ACTION", evidence={"correctTile": 20})
        self.assertNotIn("SECRET", json.dumps(exercise(focus)))
        self.assertNotIn("correctTile", json.dumps(exercise(focus)))


if __name__ == "__main__":
    unittest.main()
