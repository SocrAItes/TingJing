"""Four-player, 136-tile MCR research environment with private observations.

Each seat owns 34 wall tiles, as in the Botzone duplicate format. Policies
receive observation() dictionaries, never this privileged environment object.
"""

from collections import Counter
from copy import deepcopy
import json
import random

from reference import RULESET_ID, integer, score_hand


ENVIRONMENT_VERSION = "mcr-botzone-136-v1"


def make_wall(seed):
    wall = [tile for tile in range(34) for _ in range(4)]
    random.Random(seed).shuffle(wall)
    return wall


def validate_wall(wall):
    if not isinstance(wall, (list, tuple)) or len(wall) != 136:
        raise ValueError("wall must contain exactly 136 tiles")
    if any(type(tile) is not int or not 0 <= tile < 34 for tile in wall):
        raise ValueError("wall tiles must be integer IDs in 0..33")
    if Counter(wall) != Counter({tile: 4 for tile in range(34)}):
        raise ValueError("wall must contain four copies of each tile")


class MahjongEnvironment:
    def __init__(self, wall, round_wind=0):
        validate_wall(wall)
        integer(round_wind, 0, 3, "round_wind")
        self.round_wind = round_wind
        self.initial_wall = tuple(wall)
        self.walls = [list(wall[seat * 34:(seat + 1) * 34]) for seat in range(4)]
        self.hands = [[0] * 34 for _ in range(4)]
        self.melds = [[] for _ in range(4)]
        self.discards = [[] for _ in range(4)]
        self.events = []
        self.pending = None
        self.result = None
        self.current = 0
        self.phase = "draw"
        self.drawn_tile = None
        self.about_kong = False
        for seat in range(4):
            for _ in range(13):
                self.hands[seat][self.walls[seat].pop()] += 1
        self._draw(0)

    @property
    def players_to_act(self):
        if self.result is not None:
            return ()
        if self.phase in ("respond", "robKong"):
            return tuple((self.current + distance) % 4 for distance in (1, 2, 3))
        return (self.current,)

    def _shown_counts(self):
        counts = [0] * 34
        for seat in range(4):
            for tile in self.discards[seat]:
                counts[tile] += 1
            for meld in self.melds[seat]:
                if meld.get("kongType") != "concealed":
                    for tile in meld["tiles"]:
                        counts[tile] += 1
        return counts

    def _score(self, player, legal_only=True):
        self_draw = self.phase == "draw"
        tile = self.drawn_tile if self_draw else self.pending["tile"]
        hand = self.hands[player].copy()
        if not self_draw:
            if hand[tile] == 4:
                return None
            hand[tile] += 1
        shown = self._shown_counts()[tile]
        if self.phase == "respond":
            shown -= 1  # The current discard is not public before this event.
        result = score_hand(dict(
            schemaVersion=1, rulesetId=RULESET_ID, concealedHand=hand,
            selfMelds=deepcopy(self.melds[player]), winningTile=tile,
            context=dict(winBy="selfDraw" if self_draw else "discard", seatWind=player,
                         roundWind=self.round_wind, flowerCount=0, is4thTile=shown == 3,
                         isAboutKong=self.about_kong if self_draw else self.phase == "robKong",
                         isWallLast=not self.walls[(self.current + 1) % 4]),
        ))
        if not result["ok"]:
            raise RuntimeError("MCR scoring failed: " + str(result["error"]))
        return result if not legal_only or result["isLegalWin"] else None

    def legal_actions(self, player):
        integer(player, 0, 3, "player")
        if player not in self.players_to_act:
            return []
        hand = self.hands[player]
        actions = []
        if self.phase != "discard" and self._score(player) is not None:
            actions.append(dict(type="hu"))
        if self.phase in ("draw", "discard"):
            actions += [dict(type="discard", tile=tile) for tile, count in enumerate(hand) if count]
            if self.phase == "draw" and self.walls[player] and self.walls[(player + 1) % 4]:
                actions += [dict(type="concealedKong", tile=tile) for tile, count in enumerate(hand) if count == 4]
                actions += [dict(type="addedKong", tile=meld["tiles"][0]) for meld in self.melds[player]
                            if meld["type"] == "pong" and hand[meld["tiles"][0]]]
            return actions
        actions.append(dict(type="pass"))
        if self.phase == "robKong" or not self.walls[(self.current + 1) % 4]:
            return actions
        tile = self.pending["tile"]
        if hand[tile] >= 2:
            actions.append(dict(type="pong", tile=tile))
        if hand[tile] == 3 and self.walls[player] and self.walls[(player + 1) % 4]:
            actions.append(dict(type="meldedKong", tile=tile))
        if player == (self.current + 1) % 4 and tile < 27:
            for start in range(max(tile // 9 * 9, tile - 2), min(tile // 9 * 9 + 6, tile) + 1):
                tiles = list(range(start, start + 3))
                if all(hand[other] >= 1 for other in tiles if other != tile):
                    actions.append(dict(type="chow", tiles=tiles))
        return actions

    def observation(self, player):
        integer(player, 0, 3, "player")
        melds = deepcopy(self.melds)
        for seat in range(4):
            if seat != player:
                for meld in melds[seat]:
                    if meld.get("kongType") == "concealed":
                        meld["tiles"] = None
        return dict(
            schemaVersion=1, observationVersion=1, rulesetId=RULESET_ID,
            environmentVersion=ENVIRONMENT_VERSION, player=player, seatWind=player,
            roundWind=self.round_wind, phase=self.phase, currentPlayer=self.current,
            concealedHand=self.hands[player].copy(), melds=melds,
            discards=deepcopy(self.discards), remainingWallCounts=[len(wall) for wall in self.walls],
            concealedCounts=[sum(hand) for hand in self.hands], pending=deepcopy(self.pending),
            drawnTile=self.drawn_tile if player == self.current and self.phase == "draw" else None,
            events=deepcopy(self.events), legalActions=self.legal_actions(player),
            result=deepcopy(self.result),
        )

    def step(self, actions):
        """Apply all simultaneous responses together; illegal moves change no state."""
        if not isinstance(actions, dict) or any(type(player) is not int for player in actions):
            raise ValueError("actions must map integer seat IDs to actions")
        if not self.players_to_act or set(actions) != set(self.players_to_act):
            raise ValueError("provide exactly the actions for players_to_act")
        # Strict JSON equality also rejects bool tile IDs (True == 1 in Python).
        validated = {}
        for player, action in actions.items():
            encoded = json.dumps(action, sort_keys=True, allow_nan=False)
            if encoded not in [json.dumps(legal, sort_keys=True) for legal in self.legal_actions(player)]:
                raise ValueError("illegal action for seat {}: {}".format(player, action))
            validated[player] = json.loads(encoded)
        actions = validated
        for player in self.players_to_act:  # Nearest player wins a multiple-Hu race.
            if actions[player]["type"] == "hu":
                self._finish_win(player)
                return
        if self.phase in ("respond", "robKong"):
            if self.phase == "robKong":
                tile = self.pending["tile"]
                meld = next(m for m in self.melds[self.current]
                            if m["type"] == "pong" and m["tiles"][0] == tile)
                meld.update(type="kong", kongType="added", tiles=[tile] * 4)
                self.pending = None
                self._draw(self.current, about_kong=True)
                return
            for player in sorted(actions):
                if actions[player]["type"] in ("pong", "meldedKong"):
                    self._claim(player, actions[player])
                    return
            for player, action in actions.items():
                if action["type"] == "chow":
                    self._claim(player, action)
                    return
            self.pending = None
            self._draw((self.current + 1) % 4)
            return
        player = self.current
        action = actions[player]
        tile = action["tile"]
        if action["type"] == "discard":
            self.hands[player][tile] -= 1
            self.discards[player].append(tile)
            self.pending = dict(player=player, tile=tile, type="discard")
            self.events.append(deepcopy(self.pending))
            self.phase = "respond"
        elif action["type"] == "concealedKong":
            self.hands[player][tile] -= 4
            self.melds[player].append(dict(type="kong", kongType="concealed", tiles=[tile] * 4,
                                           owner="self", open=False, fromPlayer=None))
            self.events.append(dict(player=player, type="concealedKong"))
            self._draw(player, about_kong=True)
        elif action["type"] == "addedKong":
            self.hands[player][tile] -= 1
            self.pending = dict(player=player, tile=tile, type="addedKong")
            self.events.append(deepcopy(self.pending))
            self.phase = "robKong"

    def _draw(self, player, about_kong=False):
        self.current = player
        self.phase = "draw"
        self.about_kong = about_kong
        if not self.walls[player]:
            self.drawn_tile = None
            self.result = dict(reason="EXHAUSTIVE_DRAW", winner=None, scores=[0] * 4)
            return
        self.drawn_tile = self.walls[player].pop()
        self.hands[player][self.drawn_tile] += 1
        self.events.append(dict(player=player, type="draw"))

    def _claim(self, player, action):
        source, tile = self.current, self.pending["tile"]
        kind = action["type"]
        tiles = action["tiles"] if kind == "chow" else [tile] * (4 if kind == "meldedKong" else 3)
        taken = tiles.copy()
        taken.remove(tile)
        for other in taken:
            self.hands[player][other] -= 1
        self.discards[source].pop()
        meld = dict(type={"chow": "chow", "pong": "pong", "meldedKong": "kong"}[kind],
                    owner="self", open=True, tiles=tiles,
                    fromPlayer={1: "right", 2: "opposite", 3: "left"}[(source - player) % 4])
        if kind == "chow":
            meld["claimedTile"] = tile
        if kind == "meldedKong":
            meld["kongType"] = "melded"
        self.melds[player].append(meld)
        self.events.append(dict(player=player, type=kind, tiles=tiles.copy(), fromPlayer=source))
        self.pending = None
        self.current = player
        self.drawn_tile = None
        self.about_kong = False
        self.phase = "discard"
        if kind == "meldedKong":
            self._draw(player, about_kong=True)

    def _finish_win(self, player):
        scoring = self._score(player)
        fan = scoring["totalFan"]
        self_draw = self.phase == "draw"
        source = None if self_draw else self.current
        if self_draw:
            scores = [-(8 + fan)] * 4
            scores[player] = 3 * (8 + fan)
        else:
            scores = [-8] * 4
            scores[source] -= fan
            scores[player] = 24 + fan
            tile = self.pending["tile"]
            self.hands[player][tile] += 1
            if self.phase == "respond":
                self.discards[source].pop()
            self.pending = None
        self.result = dict(reason="SELF_DRAW" if self_draw else "ROBBING_KONG" if self.phase == "robKong" else "DISCARD_WIN",
                           winner=player, source=source, scores=scores, scoring=scoring)
        self.events.append(dict(player=player, type="hu", source=source, scores=scores.copy()))

    def assert_invariants(self):
        """Privileged diagnostic; physical tile conservation throughout the game."""
        counts = [0] * 34
        for seat in range(4):
            for tile, count in enumerate(self.hands[seat]):
                assert type(count) is int and 0 <= count <= 4
                counts[tile] += count
            for tile in self.walls[seat] + self.discards[seat]:
                counts[tile] += 1
            for meld in self.melds[seat]:
                for tile in meld["tiles"]:
                    counts[tile] += 1
        if self.phase == "robKong" and self.pending is not None:
            counts[self.pending["tile"]] += 1
        assert counts == [4] * 34, counts
        if self.result is None:
            for seat in range(4):
                extra = int(seat == self.current and self.phase in ("draw", "discard"))
                assert sum(self.hands[seat]) == 13 - 3 * len(self.melds[seat]) + extra
