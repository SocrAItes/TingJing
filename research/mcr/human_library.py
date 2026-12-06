"""Verified public-record views and a decision adapter for the existing coach."""

from copy import deepcopy
from functools import lru_cache
from types import SimpleNamespace

from coach import explain
from efficiency import analyze
from human_sources import prepare
from human_styles import game_style, player_profiles, STYLES
from review_focus import TOPICS, assess
from tziakcha_replay import TziakchaReplay, counts


def learning_focus(observation, action):
    data = analyze(observation)
    focus = assess(data, action)
    if focus["isFocus"]:
        return focus
    candidates = data["discards"]
    minimum = min(item["shanten"] for item in candidates)
    best = [item for item in candidates if item["shanten"] == minimum]
    if minimum == 0 and any(any(w["unseen"] and (not w["selfDraw"]["legal"] or not w["discard"]["legal"]) for w in item["waits"]) for item in best):
        code = "eight-fan"
    elif len({item["shanten"] for item in candidates}) > 1:
        code = "shanten"
    elif max(item["effectiveCount"] for item in best) - min(item["effectiveCount"] for item in best) >= 4:
        code = "ukeire"
    else:
        return focus
    reason = dict(shanten="本步合法弃牌可形成不同向听，适合练习推进速度与做番的取舍。",
                  ukeire="本步同向听弃牌的进张存在差异，可先计算再对照参赛者选择。",
                  **{"eight-fan": "本步有形式听牌与普通八番等待的差别，适合分开核验自摸和荣和。"})[code]
    focus.update(priority=1, isFocus=True, message=reason,
                 issues=[dict(code=code, topic=TOPICS[code][0], priority=1, reason=reason, evidence={})])
    return focus


class HumanGame:
    def __init__(self, source, replay):
        self.source = source
        self.replay_data = replay
        self.id = "human-" + source["record"]["id"]
        self.seat = source["referenceSeat"]
        self.env = SimpleNamespace(result=replay.result)
        self.decisions = [decision for decision in replay.decisions if decision["player"] == self.seat]
        self.info = dict(replayId=self.id, gameId=source["record"]["id"], source="human", isHumanReference=True,
                         filename="雀渣公开高分参赛者牌谱", tags=["高分参赛者", "原谱参考", "含花国标"],
                         players=[p["n"] for p in source["record"]["step"]["p"]], scores=replay.result["scores"],
                         referenceSeat=self.seat, referenceName=source["qualification"]["name"], referencePlayer=source["qualification"]["playerId"],
                         qualification=deepcopy(source["qualification"]), originalUrl=source["originalUrl"],
                         archiveUrl=source["archiveUrl"], sha256=source["sha256"],
                         title=source["record"]["step"]["g"]["t"], decisions=len(self.decisions))
        self.info["style"] = game_style(replay, self.seat)
        self.info["chagaOpponents"] = sum(p["n"].upper().startswith("CHAGA") for i, p in enumerate(source["record"]["step"]["p"]) if i != self.seat)
        self.info["tags"] += [STYLES[code] for code in self.info["style"]["cases"]]
        if self.info["chagaOpponents"]:
            self.info["tags"].append("含CHAGA对手")
        self.info["importNotes"] = list(dict.fromkeys(replay.notes))
        self.info["excludedFlowerDecisions"] = sum(d["player"] == self.seat for d in replay.excluded_decisions)
        if replay.result["reason"] == "EXHAUSTIVE_DRAW":
            self.info["tags"].append("流局")
        if any(e["type"] == "huAttempt" for e in replay.events):
            self.info["tags"].append("含未结算和牌请求")
            self.info["importNotes"].append("原谱中的未结算和牌请求已保留；不作为和牌成功或玩家错和结论。")
        if any(any(t >= 136 for hand in f["hands"] for t in hand) for f in replay.frames):
            self.info["tags"].append("含未补花牌")
            self.info["importNotes"].append("原谱曾将花牌留在暗手；这些局面单独展示花牌，持花席位的弃牌只回放，不送入34种牌训练。")

    def review(self, index):
        return deepcopy(self._review(index))

    @lru_cache(maxsize=128)
    def _review(self, index):
        if type(index) is not int or not 0 <= index <= len(self.decisions):
            raise ValueError("高分参赛者复盘决策超出范围。")
        frame = self.decisions[index]["frame"] if index < len(self.decisions) else len(self.replay_data.frames) - 1
        view = self.frame(frame, self.seat)
        view.update(kind="expert-review", index=index, total=len(self.decisions), hintUsed=False)
        if index < len(self.decisions):
            action = self.decisions[index]["action"]
            view.update(suggestion=deepcopy(action), actualAction=deepcopy(action), referenceKind="human-record",
                        coaching=explain(view["observation"], action, actual=action, reference_kind="human-record"),
                        exerciseFocus=learning_focus(view["observation"], action))
        return view

    def frame(self, index, seat):
        if type(index) is not int or not 0 <= index < len(self.replay_data.frames) or type(seat) is not int or not 0 <= seat < 4:
            raise ValueError("高分参赛者牌谱步骤或视角无效。")
        frame = self.replay_data.frames[index]
        observation = self.replay_data.observation(index, seat)
        reveal = None
        if observation["result"]:
            hands = [counts(hand) for hand in frame["hands"]]
            winner = observation["result"]["winner"]
            if winner is not None:
                hands[winner] = counts(self.source["record"]["step"]["y"][winner]["h"]["s"])
                observation["concealedCounts"][winner] = sum(hands[winner])
            observation["concealedHand"] = hands[seat]
            reveal = dict(hands=hands, concealedFlowers=[[t - 136 for t in hand if t >= 136] for hand in frame["hands"]],
                          melds=[[{k: deepcopy(v) for k, v in m.items() if k != "physical"} for m in group] for group in frame["melds"]])
        action = frame["action"]
        public_action = deepcopy(action)
        if public_action and public_action["type"] == "concealedKong" and frame["actor"] != seat:
            public_action.pop("tile", None)
        held_flowers = bool(observation["concealedFlowers"])
        coached = action is not None and action["type"] == "discard" and frame["actor"] == seat == self.seat and not held_flowers
        return dict(kind="external", replayId=self.id, gameId=self.id, index=index, total=len(self.replay_data.frames) - 1,
                    revision=frame["sourceStep"], sourceStep=frame["sourceStep"], seat=seat, observation=observation,
                    source=deepcopy(self.info), players=[dict(id="recorded-player", name=name) for name in self.info["players"]],
                    suggestion=deepcopy(action) if coached else None, actualAction=None, referenceKind="human-record",
                    analysis=None, coaching=explain(observation, action, reference_kind="human-record") if coached else None,
                    coachingUnavailableReason="当前暗手含未补花牌，只作原谱回放，不对缺张的34种牌手牌计算牌效。" if held_flowers else None,
                    reveal=reveal, actualActions=[dict(player=frame["actor"], action=public_action)] if action else [])

    def replay(self, game_id):
        if game_id != self.id:
            raise ValueError("牌谱编号不一致。")
        result = deepcopy(self.source["record"])
        for player in result["step"]["p"]:
            player.pop("r", None)
        result["step"].pop("r", None)
        return result


class HumanLibrary:
    def __init__(self, directory=None):
        self.games = {}
        self.rejected = []
        self.error = None
        self.players = []
        if directory is not None:
            try:
                sources = prepare(directory)
                for source in sources:
                    try:
                        game = HumanGame(source, TziakchaReplay(source["record"]))
                        self.games[game.id] = game
                    except ValueError as error:
                        self.rejected.append(dict(recordId=source["record"]["id"], playerId=source["qualification"]["playerId"], reason=str(error)))
                self.players = player_profiles(self.games.values(), self.rejected)
            except (OSError, ValueError, KeyError, StopIteration) as error:
                self.error = "高分参赛者牌谱暂不可用：" + str(error)

    def game(self, game_id):
        if game_id not in self.games:
            raise ValueError("找不到已核验的高分参赛者牌谱。")
        return self.games[game_id]

    def catalog(self):
        return [deepcopy(game.info) for game in self.games.values()]
