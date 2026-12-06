"""Replay physical Tziakcha tiles with flowers; expose only a selected seat's view.

Format reference: tziakcha-stats/tziakcha_record_miner @ 3b02ef42 (MIT).
This is an independent reader, not a conversion to Botzone's four private walls.
"""

from collections import Counter
from copy import deepcopy

from reference import RULESET_ID, score_hand


TILES = list(range(9)) + list(range(18, 27)) + list(range(9, 18)) + list(range(27, 34))
OFFERS = {1: "left", 2: "opposite", 3: "right"}


def require(condition, message):
    if not condition:
        raise ValueError("雀渣牌谱校验失败：" + message)


def tile_id(physical):
    require(type(physical) is int and 0 <= physical < 136, "非法非花牌编号")
    return TILES[physical // 4]


def counts(physical):
    result = [0] * 34
    for value in physical:
        if value < 136:
            result[tile_id(value)] += 1
    return result


class TziakchaReplay:
    def __init__(self, record):
        step = record["step"]
        require(record["script"] == "<Decoded>", "需要解码后的原始记录")
        require(step["g"].get("b") == 8 and step["g"].get("l") == 8, "仅支持八番起和的国标记录")
        self.record = record
        self.frames = []
        self.decisions = []
        self.excluded_decisions = []
        self.notes = []
        self.hands = [[] for _ in range(4)]
        self.melds = [[] for _ in range(4)]
        self.rivers = [[] for _ in range(4)]
        self.flowers = [[] for _ in range(4)]
        self.events = []
        self.pending = None
        self.current = 0
        self.drawn = None
        self.phase = "draw"
        self.kong_draw = False
        self.result = None
        self.round_wind = (step["i"] // 4) % 4
        original = list(bytes.fromhex(step["w"]))
        require(sorted(original) == list(range(144)), "原始牌墙必须是144张不重复的实体牌")
        dice = [(step["d"] >> (4 * i)) & 15 for i in range(4)]
        require(all(1 <= n <= 6 for n in dice), "骰子无效")
        cut = (((-(dice[0] + dice[1] - 1) + 12) % 4) * 36 + sum(dice) * 2) % 144
        self.wall = original[cut:] + original[:cut]
        self.front, self.back = 0, 143
        for _ in range(3):
            for player in range(4):
                self.hands[player].extend(self.wall[self.front:self.front + 4]); self.front += 4
        for player in range(4):
            self.hands[player].append(self.wall[self.front]); self.front += 1
        self.drawn = self.wall[self.front]; self.hands[0].append(self.drawn); self.front += 1
        self.used = set(range(self.front))
        started = False
        previous_time = -1
        for source_index, raw in enumerate(step["a"]):
            require(isinstance(raw, list) and len(raw) == 3 and all(type(n) is int for n in raw), "动作格式无效")
            combined, data, milliseconds = raw
            player, kind = (combined >> 4) & 3, combined & 15
            require(milliseconds >= max(0, previous_time) and 0 <= combined < 64 and data >= 0 and 0 <= kind <= 9, "动作时间或类型无效")
            previous_time = milliseconds
            if kind in (3, 4, 5) and data == 0:
                continue  # A source-side unsuccessful claim, not an executed meld.
            if kind == 0:
                started = True; self.current = 0; self.phase = "draw"
            if kind in (2, 3, 4, 5, 6) and started:
                action = self.action(player, kind, data)
                frame = self.capture(source_index, player, action)
                if kind == 2:
                    require(player == self.current and len(self.hands[player]) == 14 - 3 * len(self.melds[player]), "弃牌轮次或暗手张数错误")
                    # Only manual discards are reference labels; autoplay/forced tiles are excluded.
                    if not ((data >> 9) & 3):
                        decision = dict(frame=len(self.frames), player=player, action=deepcopy(action))
                        if self.held_flowers(player):
                            self.excluded_decisions.append(dict(decision, reason="暗手含未补花牌，仅回放，不作34种牌牌效训练"))
                        else:
                            self.decisions.append(decision)
                self.frames.append(frame)
            self.apply(player, kind, data)
            self.conservation()
        if self.result is None:
            require(len(self.used) == 144 and self.front > self.back and self.phase == "respond"
                    and all(len(self.hands[p]) == 13 - 3 * len(self.melds[p]) for p in range(4))
                    and all(not entry for entry in step["y"]) and step["s"] == [0, 0, 0, 0], "记录没有可核验的完整终局")
            self.result = dict(type="draw", reason="EXHAUSTIVE_DRAW", winner=None, fromPlayer=None,
                               scores=[0, 0, 0, 0], scoring=None)
            self.events.append(dict(type="exhaustiveDraw", player=self.current))
        self.phase = "finished"
        require(len(step["s"]) == 4 and self.result["scores"] == step["s"], "终局得分与原记录不符")
        self.frames.append(self.capture(len(step["a"]), self.current, None))

    def take(self, physical, backward=False):
        require(self.front <= self.back, "摸取空牌墙")
        # Back replacements take the upper tile of the last stack, then its lower tile.
        index = self.back ^ 1 if backward else self.front
        if index in self.used:
            # Front draws and paired back draws can meet inside the final stack.
            # The logical cursors then name an already consumed physical slot.
            index = self.back if backward else self.front ^ 1
            require(self.front == self.back and len(self.used) == 143 and index not in self.used,
                    "末墩补牌位置无效")
            self.notes.append("末墩前后摸牌交会，已核对该墩唯一剩余实体牌的位置。")
        require(index not in self.used and self.wall[index] == physical, "摸牌与原始牌墙不符")
        self.used.add(index)
        if backward:
            self.back -= 1
        else:
            self.front += 1

    def remove(self, player, physical):
        require(physical in self.hands[player], "动作使用了不在暗手中的实体牌")
        self.hands[player].remove(physical)

    def conservation(self):
        physical = [tile for index, tile in enumerate(self.wall) if index not in self.used]
        physical += [t for hand in self.hands for t in hand]
        physical += [t for river in self.rivers for t in river]
        physical += [t for flowers in self.flowers for t in flowers]
        physical += [t for group in self.melds for meld in group for t in meld["physical"]]
        require(sorted(physical) == list(range(144)), "实体牌守恒失败")

    def action(self, player, kind, data):
        if kind == 2:
            return dict(type="discard", tile=tile_id(data & 255))
        if kind == 6:
            # A source Hu row is not necessarily the terminal settlement.
            # Zero-fan requests can precede another seat's win or confirmation.
            if data >> 1 == 0:
                return dict(type="huAttempt", reportedFan=0)
            scored = self.scoring(player, self.phase == "draw" and player == self.current)
            return dict(type="huAttempt", reportedFan=data >> 1) if not scored["isLegalWin"] else dict(type="hu")
        base = (data & 63) * 4
        if kind == 3:
            return dict(type="chow", tiles=[tile_id(base + d) for d in (-4, 0, 4)])
        if kind == 4:
            return dict(type="pong", tile=tile_id(base))
        return dict(type="addedKong" if data & 0x300 == 0x300 else "concealedKong" if (data >> 6) & 3 == 0 else "meldedKong", tile=tile_id(base))

    def shown(self):
        result = [0] * 34
        for river in self.rivers:
            for physical in river:
                result[tile_id(physical)] += 1
        for group in self.melds:
            for meld in group:
                if meld.get("kongType") != "concealed":
                    for tile in meld["tiles"]:
                        result[tile] += 1
        return result

    def scoring(self, player, self_draw):
        physical = self.drawn if self_draw else self.pending["physical"]
        tile = tile_id(physical)
        hand = counts(self.hands[player])
        if not self_draw:
            hand[tile] += 1
        public = self.shown()[tile] - (not self_draw and self.pending["type"] == "discard")
        melds = [{k: deepcopy(v) for k, v in meld.items() if k != "physical"} for meld in self.melds[player]]
        result = score_hand(dict(schemaVersion=1, rulesetId=RULESET_ID, concealedHand=hand, selfMelds=melds, winningTile=tile,
                                context=dict(winBy="selfDraw" if self_draw else "discard", seatWind=player, roundWind=self.round_wind,
                                             flowerCount=len(self.flowers[player]), is4thTile=public == 3,
                                             isAboutKong=self.kong_draw if self_draw else self.pending["type"] == "addedKong",
                                             isWallLast=self.front > self.back)))
        require(result["ok"], "算番接口错误")
        return result

    def legal_discards(self, player):
        if self.held_flowers(player):
            return []  # Never give a shortened 34-type hand to the coach.
        hand = counts(self.hands[player])
        actions = [dict(type="discard", tile=tile) for tile, n in enumerate(hand) if n]
        if self.phase == "draw":
            if self.drawn is not None and self.drawn < 136 and self.scoring(player, True)["isLegalWin"]:
                actions.insert(0, dict(type="hu"))
            if self.front <= self.back:
                actions += [dict(type="concealedKong", tile=tile) for tile, n in enumerate(hand) if n == 4]
                actions += [dict(type="addedKong", tile=meld["tiles"][0]) for meld in self.melds[player]
                            if meld["type"] == "pong" and hand[meld["tiles"][0]]]
        return actions

    def held_flowers(self, player):
        return [tile - 136 for tile in self.hands[player] if tile >= 136]

    def apply(self, player, kind, data):
        physical = data & 255
        if kind == 1:
            flower = 136 + ((data >> 8) & 15)
            self.remove(player, flower); self.flowers[player].append(flower)
            self.take(physical, True); self.hands[player].append(physical)
            if player == self.current:
                self.drawn = physical
            self.events.append(dict(type="flower", player=player, count=len(self.flowers[player])))
        elif kind == 7:
            self.take(physical, bool(data & 0x100)); self.hands[player].append(physical)
            self.current, self.drawn, self.phase = player, physical, "draw"
            if not data & 0x100:
                self.kong_draw = False
            self.events.append(dict(type="draw", player=player, tile=tile_id(physical) if physical < 136 else None))
        elif kind == 2:
            self.remove(player, physical); self.rivers[player].append(physical)
            self.pending = dict(type="discard", player=player, physical=physical)
            self.phase, self.kong_draw, self.drawn = "respond", False, None
            self.events.append(dict(type="discard", player=player, tile=tile_id(physical)))
        elif kind in (3, 4, 5):
            require(data != 0, "不支持无效副露指令")
            base, direction = (data & 63) * 4, (data >> 6) & 3
            action = self.action(player, kind, data)
            if kind == 3:
                direction = 1  # Chow's middle bits encode the claimed position, not the source seat.
            if action["type"] == "addedKong":
                physical = base + ((data >> 10) & 3)
                self.remove(player, physical)
                meld = next((m for m in self.melds[player] if m["type"] == "pong" and m["tiles"][0] == tile_id(base)), None)
                require(meld is not None, "补杠没有原碰")
                meld.update(type="kong", kongType="added", tiles=[tile_id(base)] * 4, physical=meld["physical"] + [physical])
                self.pending = dict(type="addedKong", player=player, physical=physical)
            else:
                if kind == 3:
                    pack = [base - 4 + ((data >> 10) & 3), base + ((data >> 12) & 3), base + 4 + ((data >> 14) & 3)]
                    require(direction == 1, "吃牌必须来自上家")
                elif kind == 4:
                    pack = [base + n for n in range(4) if n != ((data >> 10) & 3)]
                else:
                    pack = list(range(base, base + 4))
                if direction:
                    source = (player - direction) % 4
                    require(self.pending is not None and source == self.pending["player"] and self.pending["physical"] in pack, "供牌来源不符")
                    offered = self.pending["physical"]
                    require(self.rivers[source] and self.rivers[source][-1] == offered, "被鸣牌不在牌河末尾")
                    self.rivers[source].pop()
                else:
                    offered = None
                for value in pack:
                    if value != offered:
                        self.remove(player, value)
                meld = dict(type="chow" if kind == 3 else "pong" if kind == 4 else "kong", tiles=[tile_id(t) for t in pack],
                            physical=pack, open=bool(direction))
                if direction:
                    meld["fromPlayer"] = OFFERS[direction]
                if kind == 3:
                    meld["claimedTile"] = tile_id(offered)
                if kind == 5:
                    meld["kongType"] = "melded" if direction else "concealed"
                self.melds[player].append(meld)
            self.current, self.phase, self.drawn = player, "discard", None
            self.kong_draw = kind == 5
            self.events.append(dict(action, player=player))
        elif kind == 6:
            if data >> 1 == 0:
                self.events.append(dict(type="huAttempt", player=player, reportedFan=0,
                                        status="unsettled"))
                return
            self_draw = self.phase == "draw" and player == self.current
            scored = self.scoring(player, self_draw)
            if not scored["isLegalWin"]:
                require(scored["isWinning"] and data >> 1 in (scored["qualifyingFan"], scored["totalFan"]),
                        "未结算和牌请求的番数无法核验")
                self.events.append(dict(type="huAttempt", player=player, reportedFan=data >> 1,
                                        status="below-minimum"))
                return
            complete = counts(self.hands[player])
            if not self_draw:
                complete[tile_id(self.pending["physical"])] += 1
            require(complete == counts(self.record["step"]["y"][player]["h"]["s"]), "原记录终局暗手与轨迹不符")
            require(scored["isLegalWin"] and scored["totalFan"] == data >> 1, "原记录和牌番数与锁定算番器不一致")
            require(self.record["step"]["y"][player].get("f") == scored["totalFan"], "动作与结算番数不一致")
            source = player if self_draw else self.pending["player"]
            fan = scored["totalFan"]
            scores = [-8 - (fan if self_draw or seat == source else 0) for seat in range(4)]
            scores[player] = -sum(value for seat, value in enumerate(scores) if seat != player)
            reason = "SELF_DRAW" if self_draw else "ROBBING_KONG" if self.pending["type"] == "addedKong" else "DISCARD_WIN"
            self.result = dict(type="hu", reason=reason, winner=player, fromPlayer=None if self_draw else source, winBy="selfDraw" if self_draw else "discard", scores=scores, scoring=scored)
            self.events.append(dict(type="hu", player=player))

    def capture(self, source_step, actor, action):
        return dict(sourceStep=source_step, actor=actor, action=deepcopy(action), hands=deepcopy(self.hands),
                    melds=deepcopy(self.melds), rivers=deepcopy(self.rivers), flowers=deepcopy(self.flowers),
                    events=deepcopy(self.events), current=self.current, phase=self.phase, drawn=self.drawn,
                    pending=deepcopy(self.pending),
                    remaining=max(0, self.back - self.front + 1), result=deepcopy(self.result),
                    legalActions=self.legal_discards(actor) if action and action["type"] == "discard" else [])

    def observation(self, index, player):
        frame = self.frames[index]
        melds = [[{k: deepcopy(v) for k, v in meld.items() if k != "physical"} for meld in group] for group in frame["melds"]]
        for seat, group in enumerate(melds):
            for meld in group:
                if seat != player and meld.get("kongType") == "concealed":
                    meld["tiles"] = None
        events = deepcopy(frame["events"])
        for event in events:
            if event["type"] == "draw" and event["player"] != player:
                event.pop("tile", None)
            if event["type"] == "concealedKong" and event["player"] != player:
                event.pop("tile", None)
        return dict(schemaVersion=1, rulesetId=RULESET_ID, observationVersion=1, player=player, seatWind=player,
                    roundWind=self.round_wind, concealedHand=counts(frame["hands"][player]), melds=melds,
                    discards=[[tile_id(t) for t in group] for group in frame["rivers"]], concealedCounts=[len(hand) for hand in frame["hands"]],
                    remainingWallCounts=[frame["remaining"], 0, 0, 0], sharedWallCount=frame["remaining"], flowerCounts=[len(g) for g in frame["flowers"]],
                    pending=dict(player=frame["pending"]["player"], tile=tile_id(frame["pending"]["physical"])) if frame["pending"] else None,
                    drawnTile=tile_id(frame["drawn"]) if frame["drawn"] is not None and frame["drawn"] < 136 and player == frame["current"] else None,
                    concealedFlowers=[tile - 136 for tile in frame["hands"][player] if tile >= 136],
                    drawnFlower=frame["drawn"] - 136 if frame["drawn"] is not None and frame["drawn"] >= 136 and player == frame["current"] else None,
                    currentPlayer=frame["current"], phase=frame["phase"], events=events, result=deepcopy(frame["result"]),
                    legalActions=deepcopy(frame["legalActions"]) if frame["actor"] == player else [])
