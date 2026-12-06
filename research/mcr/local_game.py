"""One local human seat and three policies, driven by the authoritative MCR table."""

from copy import deepcopy
import json
import re
import secrets

from environment import ENVIRONMENT_VERSION, MahjongEnvironment
from reference import ENGINE_VERSION, RULESET_ID
from coach import explain, validate_ranking


class StaleGame(ValueError):
    pass


class LocalGame:
    def __init__(self, wall, policies, model, round_wind=0):
        if len(policies) != 4:
            raise ValueError("exactly four policies required")
        self.env = MahjongEnvironment(wall, round_wind)
        self.policies = policies
        self.model = deepcopy(model)
        self.id = secrets.token_urlsafe(18)
        self.revision = 0
        self.actions = []
        self.decisions = []
        self.advice = None
        self.analysis = None
        self.hint_visible = False
        self._advance()

    def _suggest(self):
        if self.advice is None:
            observation = self.env.observation(0)
            advice = self.policies[0](observation)
            if advice not in observation["legalActions"]:
                raise ValueError("模型建议不属于当前合法动作，请重新载入对局。")
            self.advice = deepcopy(advice)
            self.analysis = deepcopy(getattr(self.policies[0], "last_analysis", None))
            validate_ranking(observation, self.analysis, self.advice)
        return deepcopy(self.advice)

    def _commit(self, human_action=None, frames=None):
        previous_events = len(self.env.events)
        moves = {}
        for seat in self.env.players_to_act:
            if seat == 0:
                self._suggest()  # Synchronize the human's private event history too.
                if self.env.legal_actions(0) != [dict(type="pass")]:
                    self.decisions.append(dict(step=self.revision, action=deepcopy(human_action),
                                               suggestion=deepcopy(self.advice), hintUsed=self.hint_visible,
                                               analysis=deepcopy(self.analysis)))
                moves[seat] = deepcopy(human_action)
                # The next private concealed-kong event must use the actual move,
                # including when the human declines the model recommendation.
                self.policies[0].last_action = deepcopy(human_action)
            else:
                moves[seat] = self.policies[seat](self.env.observation(seat))
        self.env.step(moves)
        self.env.assert_invariants()
        self.actions.append(deepcopy(moves))
        self.revision += 1
        self.advice = None
        self.analysis = None
        self.hint_visible = False
        if frames is not None and any(event["type"] != "draw" for event in self.env.events[previous_events:]):
            frames.append(self.snapshot())

    def _advance(self, frames=None):
        while self.env.result is None:
            if 0 in self.env.players_to_act:
                legal = self.env.legal_actions(0)
                if legal != [dict(type="pass")]:
                    return
                self._commit(dict(type="pass"), frames)
            else:
                self._commit(frames=frames)

    def check_version(self, game_id, revision):
        if game_id != self.id or type(revision) is not int or revision != self.revision:
            raise StaleGame("牌局已更新，请刷新当前牌桌后重试。")

    def step(self, game_id, revision, action, frames=None):
        self.check_version(game_id, revision)
        if self.env.result is not None:
            raise ValueError("本局已结束，请新开一局。")
        encoded = json.dumps(action, sort_keys=True, allow_nan=False)
        if encoded not in [json.dumps(item, sort_keys=True) for item in self.env.legal_actions(0)]:
            raise ValueError("请选择当前牌局的合法动作。")
        self._commit(action, frames)
        self._advance(frames)
        state = self.snapshot()
        if frames is not None and (not frames or frames[-1]["revision"] != self.revision):
            frames.append(state)
        return state

    def hint(self, game_id, revision):
        self.check_version(game_id, revision)
        if self.env.result is None:
            self._suggest()
            self.hint_visible = True
        return self.snapshot()

    def snapshot(self):
        return dict(gameId=self.id, revision=self.revision, model=deepcopy(self.model),
                    players=[deepcopy(getattr(policy, "profile_info", None)) for policy in self.policies],
                    observation=self.env.observation(0),
                    coaching=explain(self.env.observation(0), self.advice, self.analysis) if self.hint_visible and not self.env.result else None,
                    reveal=dict(hands=deepcopy(self.env.hands), melds=deepcopy(self.env.melds)) if self.env.result else None,
                    suggestion=deepcopy(self.advice) if self.hint_visible else None)

    def record(self):
        """Privileged local storage format; never send this during a live game."""
        return dict(recordVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                    engineVersion=ENGINE_VERSION, gameId=self.id, model=deepcopy(self.model),
                    roundWind=self.env.round_wind, wall=list(self.env.initial_wall),
                    policyProfiles=[getattr(policy, "profile", None) for policy in self.policies],
                    actions=deepcopy(self.actions), decisions=deepcopy(self.decisions),
                    hintVisible=self.hint_visible, result=deepcopy(self.env.result))

    @classmethod
    def restore(cls, record, policies, model):
        for key, expected in (("recordVersion", 1), ("rulesetId", RULESET_ID),
                              ("environmentVersion", ENVIRONMENT_VERSION), ("engineVersion", ENGINE_VERSION)):
            if type(record.get(key)) is not type(expected) or record[key] != expected:
                raise ValueError("存档版本不兼容：" + key)
        if record.get("model") != model:
            raise ValueError("存档模型版本不一致，请使用原模型恢复。")
        profiles = [getattr(policy, "profile", None) for policy in policies]
        legacy = ["ensemble" if profile is not None else None for profile in profiles]
        if record.get("policyProfiles", legacy) != profiles:
            raise ValueError("存档对手阵容不一致，请使用原策略恢复。")
        if not isinstance(record.get("gameId"), str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", record["gameId"]):
            raise ValueError("invalid saved game ID")
        game = cls(record["wall"], policies, model, record["roundWind"])
        game.id = record["gameId"]
        decisions = iter(record["decisions"])
        for raw_moves in record["actions"]:
            moves = {int(seat): action for seat, action in raw_moves.items()}
            if set(moves) != set(game.env.players_to_act):
                raise ValueError("存档动作顺序损坏。")
            for seat, action in moves.items():
                observation = game.env.observation(seat)
                policy = policies[seat]
                if hasattr(policy, "observe"):
                    policy.observe(observation)
                else:
                    policy(observation)
                policy.last_action = deepcopy(action)
                if seat == 0 and observation["legalActions"] != [dict(type="pass")]:
                    decision = next(decisions, None)
                    if (not isinstance(decision, dict) or type(decision.get("step")) is not int
                            or decision["step"] != game.revision or decision.get("action") != action
                            or decision.get("suggestion") not in observation["legalActions"]
                            or type(decision.get("hintUsed")) is not bool):
                        raise ValueError("存档决策记录损坏。")
                    validate_ranking(observation, decision.get("analysis"), decision["suggestion"])
                    game.decisions.append(deepcopy(decision))
            game.env.step(moves)
            game.env.assert_invariants()
            game.actions.append(deepcopy(moves))
            game.revision += 1
        if next(decisions, None) is not None or game.env.result != record.get("result"):
            raise ValueError("存档结算或决策记录损坏。")
        if game.env.result is None and (0 not in game.env.players_to_act
                                       or game.env.legal_actions(0) == [dict(type="pass")]):
            raise ValueError("存档没有停在玩家决策点。")
        if type(record.get("hintVisible")) is not bool:
            raise ValueError("invalid saved hint state")
        if record["hintVisible"]:
            game.hint(game.id, game.revision)
        return game

    def review(self, index):
        if self.env.result is None:
            raise ValueError("对局结束后才可复盘。")
        if type(index) is not int or not 0 <= index <= len(self.decisions):
            raise ValueError("复盘步骤超出范围。")
        decision = self.decisions[index] if index < len(self.decisions) else None
        step = decision["step"] if decision else self.revision
        env = MahjongEnvironment(self.env.initial_wall, self.env.round_wind)
        for moves in self.actions[:step]:
            env.step(moves)
        return dict(gameId=self.id, revision=step, model=deepcopy(self.model), observation=env.observation(0),
                    analysis=deepcopy(decision.get("analysis")) if decision else None,
                    coaching=explain(env.observation(0), decision["suggestion"], decision.get("analysis"), decision["action"]) if decision else None,
                    players=[deepcopy(getattr(policy, "profile_info", None)) for policy in self.policies],
                    reveal=dict(hands=deepcopy(env.hands), melds=deepcopy(env.melds)) if env.result else None,
                    suggestion=deepcopy(decision["suggestion"]) if decision else None,
                    actualAction=deepcopy(decision["action"]) if decision else None,
                    hintUsed=decision["hintUsed"] if decision else False, index=index, total=len(self.decisions))

    def replay(self, game_id):
        if game_id != self.id:
            raise StaleGame("牌局已更新，请刷新当前牌桌后重试。")
        if self.env.result is None:
            raise ValueError("整局结束后才可导出牌谱，避免泄露牌墙。")
        return dict(schemaVersion=1, rulesetId=RULESET_ID, environmentVersion=ENVIRONMENT_VERSION,
                    engine=dict(name="PyMahjongGB", version=ENGINE_VERSION),
                    roundWind=self.env.round_wind, wall=list(self.env.initial_wall),
                    policies=[dict(type="human", seat=0)] + [
                        dict(deepcopy(self.model), profile=deepcopy(policy.profile_info))
                        if getattr(policy, "profile", "ensemble") != "ensemble" else deepcopy(self.model)
                        for policy in self.policies[1:]],
                    actions=deepcopy(self.actions), result=deepcopy(self.env.result))
