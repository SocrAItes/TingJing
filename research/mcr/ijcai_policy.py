"""Pinned upstream features/weights, bridged to TingJing's verified legal actions."""

import importlib.util
from copy import deepcopy
from functools import lru_cache
from pathlib import Path
import sys
import types

import numpy as np

from fetch_ijcai import verify
from reference import tile_code


UPSTREAM_TILES = [prefix + str(rank) for prefix, end in (("W", 9), ("T", 9), ("B", 9), ("F", 4), ("J", 3))
                  for rank in range(1, end + 1)]
OFFSETS = {"discard": 2, "pong": 99, "meldedKong": 133, "concealedKong": 167, "addedKong": 201}

# IDs version both model selection and the style rules below. Keep v1 behavior
# stable so saved tables continue with exactly the same opponents after restart.
PROFILES = {
    "ensemble": dict(name="kdens3", models=(0, 1, 2),
                     description="原版三模型集成，对各模型的合法动作概率取均值。"),
    "balanced-s0-v1": dict(name="均衡 · S0", models=(0,),
                           description="使用学生模型 S0，按模型偏好选择合法动作。"),
    "attacking-s1-v1": dict(name="进攻 · S1", models=(1,),
                            description="使用学生模型 S1，提高吃、碰、杠的选择倾向。"),
    "careful-s2-v1": dict(name="谨慎 · S2", models=(2,),
                          description="使用学生模型 S2，后半局更偏向公开较多或对手近期舍过的牌，减少吃碰明杠。"),
}
NEW_GAME_PROFILES = ("ensemble", "balanced-s0-v1", "attacking-s1-v1", "careful-s2-v1")


def profile_info(profile, source):
    if profile not in PROFILES:
        raise ValueError("unknown opponent profile: " + str(profile))
    spec = PROFILES[profile]
    files = ["kdens_s{}_fp16.npz".format(index) for index in spec["models"]]
    return dict(id=profile, name=spec["name"], description=spec["description"],
                models=list(spec["models"]), weights={name: source["files"][name] for name in files})


def style_biases(profile, observation, actions):
    """Small log-probability preferences using public information only."""
    bonuses = np.zeros(len(actions), dtype=np.float64)
    if profile == "attacking-s1-v1":
        claims = dict(chow=.45, pong=.55, meldedKong=.5, concealedKong=.2, addedKong=.3)
        return np.asarray([claims.get(action["type"], 0) for action in actions])
    if profile != "careful-s2-v1":
        return bonuses
    if observation is None:
        raise ValueError("careful profile requires a private observation")
    seat = observation["player"]
    others = [player for player in range(4) if player != seat]
    public = [0] * 34
    for cards in observation["discards"]:
        for tile in cards:
            public[tile] += 1
    for melds in observation["melds"]:
        for meld in melds:
            for tile in meld.get("tiles") or []:
                public[tile] += 1
    progress = 1 - min(84, sum(observation["remainingWallCounts"])) / 84
    opened = max(len(observation["melds"][player]) for player in others) / 4
    pressure = .35 + .65 * max(progress, opened)
    for index, action in enumerate(actions):
        if action["type"] == "discard":
            tile = action["tile"]
            recent = sum(tile in observation["discards"][player][-6:] for player in others) / 3
            # MCR has no permanent furiten: a previous discard is a soft signal,
            # never an assertion that this tile cannot deal into a winning hand.
            bonuses[index] = pressure * (.7 * min(public[tile], 3) / 3 + .5 * recent)
        elif action["type"] in ("chow", "pong", "meldedKong", "addedKong"):
            bonuses[index] = -.35 * pressure
    return bonuses


def action_id(action, pending_tile=None):
    if not isinstance(action, dict):
        raise ValueError("action must be an object")
    kind = action["type"]
    expected_keys = {"type"} if kind in ("pass", "hu") else {"type", "tiles" if kind == "chow" else "tile"}
    if set(action) != expected_keys:
        raise ValueError("unexpected action fields")
    if kind in ("pass", "hu"):
        return int(kind == "hu")
    if kind == "chow":
        tiles = action["tiles"]
        if (not isinstance(tiles, list) or len(tiles) != 3 or any(type(tile) is not int for tile in tiles)
                or not 0 <= tiles[0] <= 24 or tiles != list(range(tiles[0], tiles[0] + 3))
                or tiles[0] // 9 != tiles[2] // 9 or pending_tile not in tiles):
            raise ValueError("invalid chow")
        middle = tile_code(action["tiles"][1])
        claimed = tile_code(pending_tile)
        if claimed[0] != middle[0] or abs(int(claimed[1]) - int(middle[1])) > 1:
            raise ValueError("chow does not match pending tile")
        return 36 + "WTB".index(middle[0]) * 21 + (int(middle[1]) - 2) * 3 + int(claimed[1]) - int(middle[1]) + 1
    return OFFSETS[kind] + UPSTREAM_TILES.index(tile_code(action["tile"]))


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@lru_cache(maxsize=2)
def load_bundle(directory):
    directory = Path(directory).resolve()
    source = verify(directory)
    # The published subclass uses no base implementation. Supply only that
    # missing interface while loading it, and restore any pre-existing module.
    previous = sys.modules.get("agent")
    stub = types.ModuleType("agent")
    stub.MahjongGBAgent = type("MahjongGBAgent", (), {})
    sys.modules["agent"] = stub
    try:
        feature_class = load_module("_ijcai_kdens3_feature", directory / "feature.py").FeatureAgent
    finally:
        if previous is None:
            del sys.modules["agent"]
        else:
            sys.modules["agent"] = previous
    forward = load_module("_ijcai_kdens3_forward", directory / "numpy_resfused.py").NumpyResFused
    models = [forward(str(directory / ("kdens_s{}_fp16.npz".format(index)))) for index in range(3)]
    return feature_class, models, source


def predict(bundle, agent, legal_actions, pending_tile=None, profile="ensemble", observation=None):
    if profile not in PROFILES:
        raise ValueError("unknown opponent profile: " + str(profile))
    if not legal_actions:
        raise ValueError("at least one legal action required")
    ids = [action_id(action, pending_tile) for action in legal_actions]
    if len(set(ids)) != len(ids) or any(not 0 <= index < 235 for index in ids):
        raise ValueError("invalid/duplicate action IDs")
    if profile != "ensemble":
        for index, action in enumerate(legal_actions):
            if action["type"] == "hu":
                return dict(action=action, actionId=ids[index], probability=1.0,
                            candidates=[dict(action=choice, probability=float(i == index)) for i, choice in enumerate(legal_actions)])
    if len(ids) == 1:
        return dict(action=legal_actions[0], actionId=ids[0], probability=1.0,
                    candidates=[dict(action=legal_actions[0], probability=1.0)])
    mask = np.zeros(235, dtype=np.float32)
    mask[ids] = 1
    features = agent._obs()["observation"]
    probabilities = np.zeros(len(ids), dtype=np.float64)
    indices = PROFILES[profile]["models"]
    for index in indices:
        logits = bundle[1][index].logits(features, mask)[ids].astype(np.float64)
        if not np.isfinite(logits).all():
            raise ValueError("IJCAI model returned non-finite logits")
        values = np.exp(logits - logits.max())
        probabilities += values / values.sum() / len(indices)
    if profile in ("attacking-s1-v1", "careful-s2-v1"):
        scores = np.log(np.maximum(probabilities, np.finfo(np.float64).tiny)) + style_biases(profile, observation, legal_actions)
        probabilities = np.exp(scores - scores.max())
        probabilities /= probabilities.sum()
    best = int(probabilities.argmax())
    return dict(action=legal_actions[best], actionId=ids[best], probability=float(probabilities[best]),
                candidates=[dict(action=action, probability=float(probabilities[index]))
                            for index, action in enumerate(legal_actions)])


def predict_requests(bundle, seat, requests, legal_actions):
    if type(seat) is not int or not 0 <= seat < 4:
        raise ValueError("seatWind must be 0..3")
    if not isinstance(requests, list) or not requests or len(requests) > 1024:
        raise ValueError("provide 1..1024 private observation requests")
    if (len(requests) < 3 or not all(isinstance(request, str) for request in requests)
            or requests[0] not in ("Wind 0", "Wind 1", "Wind 2", "Wind 3")
            or len(requests[1].split()) != 14 or not requests[1].startswith("Deal ")):
        raise ValueError("history must start with Wind and a 13-tile Deal, followed by a decision event")
    agent = bundle[0](seat)
    for request in requests:
        if not isinstance(request, str) or len(request) > 512:
            raise ValueError("invalid upstream request")
        agent.request2obs(request)
    pending = getattr(agent, "curTile", None)
    return predict(bundle, agent, legal_actions, UPSTREAM_TO_LOCAL.get(pending))


UPSTREAM_TO_LOCAL = {tile_code(tile): tile for tile in range(34)}


class IJCAIPolicy:
    def __init__(self, directory, profile="ensemble"):
        if profile not in PROFILES:
            raise ValueError("unknown opponent profile: " + str(profile))
        self.bundle = load_bundle(str(Path(directory).resolve()))
        self.profile = profile
        self.profile_info = deepcopy(profile_info(profile, self.bundle[2]))
        self.agent = None
        self.processed = 0
        self.last_action = None
        self.last_analysis = None
        self.requests = []

    def _feed(self, request):
        self.requests.append(request)
        self.agent.request2obs(request)

    def observe(self, observation):
        """Rebuild private features from actual history, without choosing a move."""
        if observation.get("observationVersion") != 1:
            raise ValueError("unsupported observation version")
        seat = observation["player"]
        if self.agent is None:
            if observation["melds"][seat]:
                raise ValueError("start IJCAI policy at the beginning of a game")
            self.agent = self.bundle[0](seat)
            self._feed("Wind " + str(observation["roundWind"]))
            initial = observation["concealedHand"].copy()
            if observation["phase"] == "draw" and observation["currentPlayer"] == seat:
                initial[observation["drawnTile"]] -= 1
            if sum(initial) != 13:
                raise ValueError("initial IJCAI hand must contain 13 tiles")
            self._feed("Deal " + " ".join(tile_code(tile) for tile, count in enumerate(initial) for _ in range(count)))
        if len(observation["events"]) < self.processed:
            raise ValueError("reset policy instance for a new game")
        for event in observation["events"][self.processed:]:
            player, kind = event["player"], event["type"]
            prefix = "Player {} ".format(player)
            if kind == "draw":
                request = "Draw " + tile_code(observation["drawnTile"]) if player == seat else prefix + "Draw"
            elif kind == "discard":
                request = prefix + "Play " + tile_code(event["tile"])
            elif kind == "chow":
                request = prefix + "Chi " + tile_code(event["tiles"][1])
            elif kind == "pong":
                request = prefix + "Peng"
            elif kind == "meldedKong":
                request = prefix + "Gang"
            elif kind == "concealedKong":
                request = prefix + "AnGang"
                if player == seat:
                    if not self.last_action or self.last_action["type"] != "concealedKong":
                        raise ValueError("missing own concealed kong history")
                    request += " " + tile_code(self.last_action["tile"])
            elif kind == "addedKong":
                request = prefix + "BuGang " + tile_code(event["tile"])
            elif kind == "hu":
                request = prefix + "Hu"
            else:
                raise ValueError("unsupported public event: " + kind)
            self._feed(request)
        self.processed = len(observation["events"])
        expected = sorted(tile_code(tile) for tile, count in enumerate(observation["concealedHand"]) for _ in range(count))
        if sorted(self.agent.hand) != expected:
            raise ValueError("IJCAI private hand desynchronized")

    def __call__(self, observation):
        self.observe(observation)
        result = predict(self.bundle, self.agent, observation["legalActions"],
                         (observation["pending"] or {}).get("tile"), self.profile, observation)
        self.last_action = result["action"]
        self.last_analysis = deepcopy(result["candidates"])
        return result["action"]
