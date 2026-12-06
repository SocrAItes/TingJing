"""Visible-state review topics, independent of model agreement and final scores."""

import json


TOPICS = {
    "shanten": ("向听取舍", "比较不同弃牌后的向听数，再选择你认为合适的动作。"),
    "ukeire": ("进张比较", "比较相同向听下的有效进张，并按可见牌核对未见余量。"),
    "dead-wait": ("可见余量", "核对进张是否已经见尽，再选择本步动作。"),
    "eight-fan": ("八番条件", "区分牌形听牌与八番成胡，分别考虑普通自摸和荣和条件。"),
    "win-opportunity": ("成胡机会", "结合裁判列出的完整合法动作，选择本步应对。"),
}


def key(action):
    return json.dumps(action, sort_keys=True, allow_nan=False)


def assess(efficiency, action):
    """Describe measurable tradeoffs; a focus is not a mistake or lost-score estimate."""
    candidates = efficiency["discards"]
    selected = next((item for item in candidates if key(item["action"]) == key(action)), None)
    issues = []

    def add(code, priority, reason, **evidence):
        issues.append(dict(code=code, topic=TOPICS[code][0], priority=priority, reason=reason, evidence=evidence))

    if efficiency["currentHuAllowed"] and action["type"] != "hu":
        add("win-opportunity", 3, "本步裁判允许和牌，实际选择了其他动作；可回看成胡机会与取舍。")
    if selected is not None:
        minimum = min(item["shanten"] for item in candidates)
        if selected["shanten"] > minimum:
            nearest = [item for item in candidates if item["shanten"] == minimum]
            if minimum == 0 and not any(item["selfDrawCount"] or item["discardCount"] for item in nearest):
                if any(item["effectiveCount"] for item in nearest):
                    add("eight-fan", 2,
                        f"存在0向听选择，但普通自摸／荣和的未见八番等待均为0张；本次保留{selected['shanten']}向听，适合比较形式听牌与做番取舍。",
                        selectedShanten=selected["shanten"], shapeMinimum=0, ordinaryEightFanWaits=0)
                else:
                    add("dead-wait", 2,
                        f"存在0向听选择，但等待已见尽；本次保留{selected['shanten']}向听，可比较未见余量与后续改良。",
                        selectedShanten=selected["shanten"], shapeMinimum=0, unseenWaits=0)
            else:
                add("shanten", 3, f"本次弃牌后为{selected['shanten']}向听，其他合法弃牌可保留{minimum}向听。",
                    selected=selected["shanten"], minimum=minimum, gap=selected["shanten"] - minimum)
        peers = [item for item in candidates if item["shanten"] == selected["shanten"]]
        best_count = max(item["effectiveCount"] for item in peers)
        gap = best_count - selected["effectiveCount"]
        if gap >= 4 and gap >= best_count * .25:
            add("ukeire", 2, f"同为{selected['shanten']}向听，本次有{selected['effectiveCount']}张未见进张，另有选择达到{best_count}张，相差{gap}张。",
                selected=selected["effectiveCount"], best=best_count, gap=gap, shanten=selected["shanten"])
        if selected["effectiveCount"] == 0:
            add("dead-wait", 3 if best_count else 2,
                "本次选择的形状进张已全部见尽，未见进张为0张；这不代表未来无法改良牌形。",
                sameShantenBest=best_count)
        if selected["shanten"] == 0:
            live_waits = [wait for wait in selected["waits"] if wait["unseen"] > 0]
            dominant = [item for item in peers if item["selfDrawCount"] >= selected["selfDrawCount"]
                        and item["discardCount"] >= selected["discardCount"]
                        and (item["selfDrawCount"] > selected["selfDrawCount"] or item["discardCount"] > selected["discardCount"])]
            if dominant and live_waits:
                other = max(dominant, key=lambda item: item["selfDrawCount"] + item["discardCount"])
                add("eight-fan", 3,
                    f"同为听牌，本次普通八番等待为自摸{selected['selfDrawCount']}张／荣和{selected['discardCount']}张；另有选择为自摸{other['selfDrawCount']}张／荣和{other['discardCount']}张未见。",
                    selectedSelfDraw=selected["selfDrawCount"], selectedDiscard=selected["discardCount"],
                    alternativeSelfDraw=other["selfDrawCount"], alternativeDiscard=other["discardCount"])
            elif any(not wait["selfDraw"]["legal"] or not wait["discard"]["legal"] for wait in live_waits):
                add("eight-fan", 2,
                    f"牌形已听牌，但部分等待在普通自摸或荣和时不足八番；可满足八番的未见量为自摸{selected['selfDrawCount']}张／荣和{selected['discardCount']}张。",
                    selfDraw=selected["selfDrawCount"], discard=selected["discardCount"])
    issues.sort(key=lambda item: -item["priority"])
    priority = max((item["priority"] for item in issues), default=0)
    return dict(version=1, priority=priority, isFocus=bool(issues), issues=issues,
                message=(issues[0]["reason"] if issues else "本次选择了裁判允许的和牌动作。" if action["type"] == "hu"
                         else "本次弃牌未触发牌效重点筛选条件，可继续比较细微取舍。" if selected is not None
                         else "吃碰杠与响应暂不作反事实牌效排名，可回看当时的副露与成胡条件。"),
                caveat="依据当时可见信息筛选学习重点；未见量不是实际牌墙，不以终局输赢或模型一致性判错。防守与做番仍需结合局面。")


def exercise(focus):
    """Question-side hints contain topics, never the historical action or benchmark."""
    issue = focus["issues"][0] if focus["issues"] else None
    code = issue["code"] if issue else None
    return dict(topic=TOPICS[code][0] if code else "综合判断", code=code,
                prompt=(TOPICS[code][1] if code else "回到当时局面，选择本步合法动作。")
                       + "提交后分别查看牌效分析和模型参考；可以有多种合理选择。")


def priority_key(card):
    focus = card["focus"]
    gaps = {item["code"]: item["evidence"].get("gap", 0) for item in focus["issues"]}
    return (-focus["priority"], -gaps.get("shanten", 0), -gaps.get("ukeire", 0), -len(focus["issues"]), card["index"])
