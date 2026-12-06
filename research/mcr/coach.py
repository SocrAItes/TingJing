"""Visible-state coaching and model-reference exercises, never outcome-based grading."""

from collections import Counter
from copy import deepcopy
import json
import math
import secrets

from environment import ENVIRONMENT_VERSION
from efficiency import analyze
from reference import RULESET_ID, score_hand
from review_focus import TOPICS, assess, exercise, priority_key


NUMERALS = "一二三四五六七八九"
NAMES = ([NUMERALS[i] + "万" for i in range(9)] + [NUMERALS[i] + "筒" for i in range(9)]
         + [NUMERALS[i] + "条" for i in range(9)] + list("东南西北中发白"))
VERBS = dict(discard="打出", chow="吃", pong="碰", meldedKong="明杠", concealedKong="暗杠", addedKong="补杠", hu="和牌", **{"pass": "过"})


def action_key(action):
    return json.dumps(action, sort_keys=True, allow_nan=False)


def action_name(action):
    tiles = action.get("tiles", [action["tile"]] if "tile" in action else [])
    return VERBS[action["type"]] + (" " + "、".join(NAMES[tile] for tile in tiles) if tiles else "")


def validate_ranking(observation, ranking, suggestion):
    if ranking is None:
        return
    legal = {action_key(action) for action in observation["legalActions"]}
    if not isinstance(ranking, list) or len(ranking) != len(legal):
        raise ValueError("模型候选记录不完整。")
    found = set()
    for item in ranking:
        key = action_key(item["action"])
        probability = item["probability"]
        if (key not in legal or key in found or type(probability) not in (int, float)
                or not math.isfinite(probability) or not 0 <= probability <= 1):
            raise ValueError("模型候选记录损坏。")
        found.add(key)
    if abs(sum(item["probability"] for item in ranking) - 1) > 1e-6:
        raise ValueError("模型候选概率不归一。")
    best = max(item["probability"] for item in ranking)
    if not any(item["action"] == suggestion and abs(item["probability"] - best) < 1e-12 for item in ranking):
        raise ValueError("模型候选与原建议不一致。")


def structure(hand):
    return dict(pairs=sum(count >= 2 for count in hand), triplets=sum(count >= 3 for count in hand),
                runs=sum(all(hand[tile + d] for d in range(3)) for tile in range(27) if tile % 9 <= 6),
                links=sum(bool(hand[tile] and hand[tile + 1]) for tile in range(26) if tile % 9 < 8))


def hand_observation(tiles, drawn_index, seat=0, round_wind=0):
    if (not isinstance(tiles, list) or len(tiles) != 14 or any(type(tile) is not int or not 0 <= tile < 34 for tile in tiles)
            or max(Counter(tiles).values()) > 4):
        raise ValueError("手牌练习需要14张有效牌，同一种牌不能超过四张。")
    if type(drawn_index) is not int or not 0 <= drawn_index < 14:
        raise ValueError("请选择摸牌位置。")
    if any(type(wind) is not int or not 0 <= wind < 4 for wind in (seat, round_wind)):
        raise ValueError("门风和圈风必须为0到3。")
    hand = [tiles.count(tile) for tile in range(34)]
    tile = tiles[drawn_index]
    scoring = score_hand(dict(schemaVersion=1, rulesetId=RULESET_ID, concealedHand=hand, selfMelds=[], winningTile=tile,
                              context=dict(winBy="selfDraw", seatWind=seat, roundWind=round_wind, flowerCount=0,
                                           is4thTile=False, isAboutKong=False, isWallLast=False)))
    if not scoring["ok"]:
        raise ValueError("国标计分引擎暂不可用：" + scoring["error"]["message"])
    actions = ([dict(type="hu")] if scoring["isLegalWin"] else [])
    actions += [dict(type="discard", tile=tile) for tile, count in enumerate(hand) if count]
    actions += [dict(type="concealedKong", tile=tile) for tile, count in enumerate(hand) if count == 4]
    walls = [21] * 4; walls[seat] = 20
    counts = [13] * 4; counts[seat] = 14
    return dict(schemaVersion=1, observationVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                player=seat, seatWind=seat, roundWind=round_wind, phase="draw", currentPlayer=seat,
                concealedHand=hand, melds=[[], [], [], []], discards=[[], [], [], []], remainingWallCounts=walls,
                concealedCounts=counts, pending=None, drawnTile=tile, events=[dict(type="draw", player=seat)],
                legalActions=actions, result=None)


def observe_action(observation, action):
    hand = observation["concealedHand"].copy()
    kind = action["type"]
    facts = []
    tags = []
    if kind == "discard":
        tile = action["tile"]
        held = hand[tile]
        neighbors = sum(hand[tile + d] for d in (-2, -1, 1, 2)
                        if tile < 27 and 0 <= tile + d < 27 and (tile + d) // 9 == tile // 9)
        facts.append(f"{NAMES[tile]}在暗手中有{held}张" + (f"，同花色前后两位内有{neighbors}张牌。" if tile < 27 else "，字牌不能组成顺子。"))
        hand[tile] -= 1
        after = structure(hand)
        facts.append(f"打出后保留{after['pairs']}种对子、{after['triplets']}种刻子；可组成的顺子有{after['runs']}种，顺子组合可能重叠。")
        public = sum(cards.count(tile) for cards in observation["discards"])
        public += sum((meld.get("tiles") or []).count(tile) for group in observation["melds"] for meld in group)
        facts.append(f"同种牌已有{public}张公开；除暗手和公开牌外还有{max(0, 4 - held - public)}张位置未知。")
        tags.append("对子取舍" if held >= 2 else "连接取舍" if neighbors else "单张取舍")
    elif kind in ("chow", "pong", "meldedKong", "addedKong"):
        tags.append("副露取舍")
        opened = any(meld.get("open", meld.get("kongType") != "concealed") for meld in observation["melds"][observation["player"]])
        facts.append("该动作会形成或升级一组公开副露。" if opened else "该动作会公开副露，原有门清条件会改变。")
        facts.append("副露后的八番门槛仍需按完整成胡牌型核实，当前不能把副露视为已经有足够番数。")
    elif kind == "concealedKong":
        tags.append("杠牌取舍")
        facts.append("暗杠保留门清条件，随后需要补牌；补牌结果当前未知。")
    elif kind == "hu":
        tags.append("和牌机会")
        facts.append("本步和牌已由国标裁判列为合法动作，满足当前局面的和牌条件。")
    else:
        tags.append("响应取舍")
        facts.append("选择过会放弃这次响应，保留当前暗手。")
        if observation.get("phase") == "robKong":
            facts.append("当前是补杠后的抢杠响应窗口。")
    if any(len(group) >= 2 for seat, group in enumerate(observation["melds"]) if seat != observation["player"]):
        facts.append("已有对手公开两组以上副露，可结合其弃牌观察；这不等于已经听牌。")
    return dict(facts=facts, tags=tags, remaining=structure(hand))


def explain(observation, suggestion, ranking=None, actual=None, reference_kind="model"):
    validate_ranking(observation, ranking, suggestion)
    observed = observe_action(observation, suggestion)
    efficiency = analyze(observation)
    discards = {action_key(item["action"]): item for item in efficiency["discards"]}
    reference = discards.get(action_key(suggestion))
    comparison = None
    if actual is not None:
        match = action_key(actual) == action_key(suggestion)
        probabilities = {action_key(item["action"]): item["probability"] for item in ranking or []}
        best = probabilities.get(action_key(suggestion))
        chosen = probabilities.get(action_key(actual))
        close = not match and chosen is not None and chosen >= best * .8
        comparison = dict(status="match" if match else "close" if close else "different", actual=deepcopy(actual),
                          actualLabel=action_name(actual), actualProbability=chosen, referenceProbability=best,
                          efficiency=discards.get(action_key(actual)),
                          facts=observe_action(observation, actual)["facts"],
                          message="与本步模型参考一致。" if match else "模型对这两个动作的偏好接近，可比较牌形取舍。" if close else "与本步模型参考不同，建议回看两种选择的牌形取舍。")
        if reference_kind == "human-record":
            comparison["message"] = "与原谱参赛者选择一致。" if match else "与原谱选择不同，可比较向听、进张、八番及防守取舍；不据此判错。"
    candidates = sorted(deepcopy(ranking or []), key=lambda item: -item["probability"])
    for candidate in candidates:
        candidate["efficiency"] = discards.get(action_key(candidate["action"]))
    focus = assess(efficiency, actual) if actual is not None else None
    if focus and reference_kind == "human-record":
        focus["caveat"] = focus["caveat"].replace("模型一致性", "原谱一致性")
    return dict(version=2, referenceKind=reference_kind, suggestion=deepcopy(suggestion), label=action_name(suggestion),
                facts=observed["facts"], tags=observed["tags"], comparison=comparison,
                efficiency=efficiency, referenceEfficiency=reference, candidates=candidates,
                focus=focus,
                basis=("参考为原始公开牌谱中的实际选择，没有模型概率；实战选择不等于唯一最优。分析只使用当时可见信息。八番分析为非花有效番，含花对局的终局总番包含实际花牌。" if reference_kind == "human-record" else "概率表示模型对合法动作的偏好，不是胜率。牌形观察依据当时可见信息，不是模型内部思路，也不按终局输赢给本步判错。"))


class CoachLibrary:
    def __init__(self, store, archived, study_predict=None, model=None):
        self.store = store
        self.archived = archived
        self.study_predict = study_predict
        self.model = model

    def create_study(self, tiles, drawn_index, seat=0, round_wind=0):
        if not self.store or not self.study_predict:
            raise ValueError("手牌练习需要本地模型与存储。")
        observation = hand_observation(tiles, drawn_index, seat, round_wind)
        suggestion, ranking = self.study_predict(observation)
        validate_ranking(observation, ranking, suggestion)
        if action_key(suggestion) not in [action_key(item) for item in observation["legalActions"]]:
            raise ValueError("模型建议不属于此手牌的合法动作。")
        record = dict(studyId="hand-" + secrets.token_urlsafe(16), model=deepcopy(self.model), observation=observation,
                      suggestion=deepcopy(suggestion), analysis=deepcopy(ranking), source="confirmed-hand-v1")
        self.store.save_coach_study(record)
        return self.study(record["studyId"], True)

    def study(self, study_id, reference=False):
        if not self.store:
            raise ValueError("手牌练习需要本地存储。")
        record = self.store.get_coach_study(study_id)
        if record["model"] != self.model:
            raise ValueError("手牌练习模型版本不一致，请使用原模型。")
        attempt = self.store.coach_attempts(study_id).get("hand")
        feedback = explain(record["observation"], record["suggestion"], record["analysis"], attempt["action"] if attempt else None) if reference or attempt else None
        seat = record["observation"]["player"]
        return dict(kind="study", studyId=study_id, index=0, total=1, observation=record["observation"],
                    players=[dict(name="你" if player == seat else "未录入", id="ensemble") for player in range(4)],
                    attempt=attempt, feedback=feedback,
                    prompt="门清起手局面练习：按所选门风、圈风和摸牌分析，其余桌面信息未录入。")

    def answer_study(self, study_id, action):
        question = self.study(study_id)
        if action_key(action) not in [action_key(item) for item in question["observation"]["legalActions"]]:
            raise ValueError("请选择此手牌的合法动作。")
        record = self.store.get_coach_study(study_id)
        coach = explain(record["observation"], record["suggestion"], record["analysis"], action)
        attempt = self.store.save_coach_attempt(study_id, "hand", action, coach["comparison"]["status"], coach["focus"])
        return dict(coaching=coach, attempt=attempt)

    def _game(self, game_id):
        game = self.archived(game_id)
        if game.env.result is None:
            raise ValueError("对局结束后才可生成训练，当前局仍可查看建议。")
        return game

    def summary(self, game_id):
        game = self._game(game_id)
        attempts = self.store.coach_attempts(game.id) if self.store else {}
        cards = []
        tags = Counter()
        for index in range(len(game.decisions)):
            view = game.review(index)
            coach = view["coaching"]
            status = coach["comparison"]["status"]
            focus = view.get("exerciseFocus", coach["focus"])
            tags.update(item["code"] for item in focus["issues"])
            cards.append(dict(index=index, step=view["revision"], tags=coach["tags"],
                              status=status, hintUsed=view["hintUsed"], attempt=attempts.get(str(index)),
                              focus=focus, exercise=exercise(focus)))
        cards.sort(key=priority_key)
        focused = [card for card in cards if card["focus"]["isFocus"]]
        human = bool(getattr(game, "info", {}).get("isHumanReference"))
        return dict(version=2, gameId=game.id, total=len(cards), different=sum(c["status"] == "different" for c in cards),
                    close=sum(c["status"] == "close" for c in cards),
                    practiced=sum(c["attempt"] is not None for c in cards),
                    focusCount=len(focused), focusPracticed=sum(c["attempt"] is not None for c in focused),
                    topics=[dict(code=code, name=TOPICS[code][0], count=count) for code, count in tags.most_common()],
                    questions=cards, training=[dict(index=card["index"], **card["exercise"]) for card in focused],
                    source=(dict(kind="human-record", label=game.info["referenceName"] + " · 公开高分参赛者牌谱", reference="原谱实际选择＋可见牌效", details=deepcopy(game.info)) if human else dict(kind="local-player-vs-ai", label="本地对局 · 玩家席位", reference="模型参考＋可见牌效")),
                    note=("按可见牌效差异选择学习主题，包含原谱中做得好的选择；重点不是参赛者失误，也不要求复现原谱动作。" if human else "优先级来自可见牌效与八番条件，模型分歧单独保留。重点不等于失误；未触发重点的决策仍可练习。"))

    def question(self, game_id, index):
        game = self._game(game_id)
        if type(index) is not int or not 0 <= index < len(game.decisions):
            raise ValueError("训练题编号超出范围。")
        view = game.review(index)
        attempts = self.store.coach_attempts(game.id) if self.store else {}
        attempt = attempts.get(str(index))
        focus = view.get("exerciseFocus", view["coaching"]["focus"])
        task = exercise(focus)
        exercises = [exercise(dict(issues=[issue])) for issue in focus["issues"]]
        human = view.get("referenceKind") == "human-record"
        prompt = task["prompt"].replace("模型参考", "原谱参赛者选择") if human else task["prompt"]
        return dict(gameId=game.id, kind="expert" if human else "local", index=index, total=len(game.decisions), observation=view["observation"],
                    players=view["players"], attempt=attempt,
                    source={key: deepcopy(view["source"][key]) for key in ("referenceName", "qualification", "originalUrl", "archiveUrl", "sha256", "title", "isHumanReference", "source", "players", "referenceSeat")} if human else None,
                    feedback=explain(view["observation"], view["suggestion"], view.get("analysis"), attempt["action"], view.get("referenceKind", "model")) if attempt else None,
                    topic=task["topic"], prompt=prompt, exercises=[dict(e, prompt=e["prompt"].replace("模型参考", "原谱参赛者选择")) for e in exercises] if human else exercises)

    def answer(self, game_id, index, action):
        question = self.question(game_id, index)
        if action_key(action) not in [action_key(item) for item in question["observation"]["legalActions"]]:
            raise ValueError("请选择本题的合法动作。")
        view = self._game(game_id).review(index)
        coach = explain(view["observation"], view["suggestion"], view.get("analysis"), action, view.get("referenceKind", "model"))
        if not self.store:
            raise ValueError("训练进度需要本地存储。")
        attempt = self.store.save_coach_attempt(game_id, str(index), action, coach["comparison"]["status"], coach["focus"])
        return dict(coaching=coach, attempt=attempt)
