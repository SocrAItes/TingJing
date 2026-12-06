"""Small diagnostic opponents, not trained Mahjong models."""

import random
import hashlib
from pathlib import Path


POLICY_NAMES = ("random", "shape")


def is_policy_spec(name):
    return name in POLICY_NAMES or (isinstance(name, str) and (
        (name.startswith("sl:") and len(name) > 3) or (name.startswith("ijcai:") and len(name) > 6)))


def policy_provenance(name):
    if name in POLICY_NAMES:
        return dict(type="builtin", name=name)
    if isinstance(name, str) and name.startswith("ijcai:"):
        from fetch_ijcai import verify
        return verify(name[6:])
    if not is_policy_spec(name):
        raise ValueError("unknown policy: " + name)
    try:
        from supervised import load_model
    except ImportError as error:
        raise ValueError("SL policies require research/mcr/requirements-learning.txt") from error
    path = Path(name[3:])
    _, metadata = load_model(path)
    return dict(type="supervised", sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                datasetManifestSha256=metadata["datasetManifestSha256"], featureVersion=metadata["featureVersion"])


def make_policy(name, seed):
    if isinstance(name, str) and name.startswith("ijcai:"):
        from ijcai_policy import IJCAIPolicy
        return IJCAIPolicy(name[6:])
    if isinstance(name, str) and name.startswith("sl:"):
        try:
            from supervised import load_policy
        except ImportError as error:
            raise ValueError("SL policies require research/mcr/requirements-learning.txt") from error
        return load_policy(name[3:])
    if name not in POLICY_NAMES:
        raise ValueError("unknown policy: " + name)
    rng = random.Random(seed)

    def choose(observation):
        actions = observation["legalActions"]
        hu = next((action for action in actions if action["type"] == "hu"), None)
        if hu is not None:
            return hu
        discards = [action for action in actions if action["type"] == "discard"]
        if discards:
            if name == "random":
                return rng.choice(discards)
            hand = observation["concealedHand"]

            def support(action):
                tile = action["tile"]
                value = (hand[tile] - 1) * 3
                if tile < 27:
                    for offset in (-2, -1, 1, 2):
                        other = tile + offset
                        if 0 <= other < 27 and other // 9 == tile // 9:
                            value += hand[other] * (2 if abs(offset) == 1 else 1)
                return value, tile

            return min(discards, key=support)
        if name == "shape":
            for kind in ("meldedKong", "pong", "chow"):
                claim = next((action for action in actions if action["type"] == kind), None)
                if claim is not None:
                    return claim
        return next(action for action in actions if action["type"] == "pass")

    return choose
