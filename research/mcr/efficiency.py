"""MCR structural efficiency and eight-fan waits, derived only from visible tiles."""

from copy import deepcopy
import ctypes
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import tempfile

from build_oracle import OFFICIAL_COMMIT, SOURCES, extract, sha256
from reference import RULESET_ID, score_hand


FORMS = ("基本和型", "七对", "十三幺", "全不靠／七星不靠", "组合龙")
ROOT = Path(__file__).resolve().parents[2]
ALGORITHM = Path("fan-calculator-usage/ChineseOfficialMahjongHelper/Classes/mahjong-algorithm")


def build_native():
    """Build locally from the already downloaded, checksum-locked judge archive."""
    wrapper = Path(__file__).with_suffix(".cpp")
    archive = ROOT / "artifacts/mcr-oracle-build/official.tar.gz"
    expected = SOURCES["official.tar.gz"][1]
    if not archive.exists() or sha256(archive) != expected:
        raise RuntimeError("国标牌效源码缺失或校验失败，请先运行 research/mcr/build_oracle.py。")
    identity = sha256(wrapper) + expected + platform.system() + platform.machine()
    key = hashlib.sha256(identity.encode()).hexdigest()[:20]
    directory = ROOT / "artifacts/mcr-efficiency-build"
    directory.mkdir(parents=True, exist_ok=True)
    library = directory / ("shanten-" + key + ".so")
    if not library.exists():
        with tempfile.TemporaryDirectory(dir=str(directory)) as temporary:
            source = Path(temporary)
            extract(archive, source, lambda path: path.parent == ALGORITHM)
            algorithm = source / ALGORITHM
            command = ["c++", "-std=c++11", "-O2", "-shared", "-fPIC", "-I" + str(algorithm),
                       str(wrapper), str(algorithm / "shanten.cpp"), "-o", str(source / "shanten.so")]
            subprocess.run(command, check=True, capture_output=True, text=True)
            (source / "shanten.so").replace(library)
    return library


@lru_cache(maxsize=1)
def load_native():
    library = ctypes.CDLL(str(build_native()))
    function = library.tingjing_shanten
    pointer = ctypes.POINTER(ctypes.c_int)
    function.argtypes = [pointer, ctypes.c_int, pointer, pointer]
    function.restype = ctypes.c_int
    return function


def shape(hand, fixed=0):
    """13-3n standing tiles; no 14-tile calls into upstream's 13-tile buffer."""
    if (len(hand) != 34 or type(fixed) is not int or not 0 <= fixed <= 4
            or any(type(n) is not int or not 0 <= n <= 4 for n in hand)
            or sum(hand) != 13 - 3 * fixed):
        raise ValueError("向听计算需要舍牌后的13−3×副露组数张暗手。")
    return _shape(tuple(hand), fixed)


@lru_cache(maxsize=8192)
def _shape(hand, fixed):
    distances, useful = (ctypes.c_int * 5)(), (ctypes.c_int * 170)()
    if load_native()((ctypes.c_int * 34)(*hand), fixed, distances, useful):
        raise ValueError("无效的向听输入。")
    best = min(distances)
    families = tuple(i for i, distance in enumerate(distances) if distance == best)
    improving = tuple(tile for tile in range(34) if hand[tile] < 4 and any(useful[i * 34 + tile] for i in families))
    return best, families, improving


def visible_counts(observation):
    known = observation["concealedHand"].copy()
    public = [0] * 34
    for group in observation["discards"]:
        for tile in group:
            known[tile] += 1
            public[tile] += 1
    for seat, group in enumerate(observation["melds"]):
        for meld in group:
            # Opponents' concealed kongs are not visible, even if a caller supplies tiles.
            if seat != observation["player"] and meld.get("kongType") == "concealed":
                continue
            for tile in meld.get("tiles") or []:
                known[tile] += 1
                if meld.get("kongType") != "concealed":
                    public[tile] += 1
    if any(n > 4 for n in known):
        raise ValueError("可见牌与暗手中同一种牌超过四张。")
    return known, public


def score_wait(hand, melds, tile, observation, public, self_draw):
    complete = list(hand); complete[tile] += 1
    result = score_hand(dict(schemaVersion=1, rulesetId=RULESET_ID, concealedHand=complete,
                            selfMelds=melds, winningTile=tile,
                            context=dict(winBy="selfDraw" if self_draw else "discard",
                                         seatWind=observation["seatWind"], roundWind=observation["roundWind"],
                                         flowerCount=0, is4thTile=public[tile] == 3 and hand[tile] == 0,
                                         isAboutKong=False, isWallLast=False)))
    if not result["ok"]:
        raise RuntimeError("国标听牌计分失败：" + result["error"]["message"])
    return dict(isWinning=result["isWinning"], legal=result["isLegalWin"], fan=result["qualifyingFan"],
                missing=max(0, 8 - result["qualifyingFan"]), patterns=result["patterns"])


def standing_analysis(hand, melds, observation, known, public):
    distance, families, improving = shape(tuple(hand), len(melds))
    own = list(hand)
    for meld in melds:
        for tile in meld["tiles"]:
            own[tile] += 1
    tiles = [dict(tile=tile, unseen=4 - known[tile]) for tile in improving if own[tile] < 4]
    effective = [item for item in tiles if item["unseen"] > 0]
    waits = []
    if distance == 0:
        for item in tiles:
            tile = item["tile"]
            waits.append(dict(item, selfDraw=score_wait(hand, melds, tile, observation, public, True),
                              discard=score_wait(hand, melds, tile, observation, public, False)))
    return dict(shanten=distance, forms=[FORMS[i] for i in families], improvingTiles=tiles,
                effectiveTypes=len(effective), effectiveCount=sum(item["unseen"] for item in effective),
                waits=waits,
                selfDrawCount=sum(item["unseen"] for item in waits if item["selfDraw"]["legal"]),
                discardCount=sum(item["unseen"] for item in waits if item["discard"]["legal"]))


@lru_cache(maxsize=512)
def _analyze(encoded):
    observation = json.loads(encoded)
    known, public = visible_counts(observation)
    melds = observation["melds"][observation["player"]]
    hand = observation["concealedHand"]
    candidates = []
    for action in observation["legalActions"]:
        if action["type"] != "discard":
            continue
        after = hand.copy(); after[action["tile"]] -= 1
        shown = public.copy(); shown[action["tile"]] += 1
        # Moving our tile into the river does not create an extra unseen copy.
        candidates.append(dict(action=action, **standing_analysis(after, melds, observation, known, shown)))
    standing = (standing_analysis(hand, melds, observation, known, public)
                if sum(hand) == 13 - 3 * len(melds) else None)
    return dict(version=1, engine=dict(name="official-mahjong-algorithm", commit=OFFICIAL_COMMIT),
                visibleCounts=known, unseenCounts=[4 - n for n in known], discards=candidates, standing=standing,
                currentHuAllowed=any(action["type"] == "hu" for action in observation["legalActions"]),
                notes=["向听按基本和型、七对、十三幺、全不靠与组合龙取最小值；0向听只表示牌形听牌。",
                       "进张数量是未见余量，包含对手暗手，不代表牌墙中实际可摸张数或胜率；已见四张的进张不计入数量。",
                       "八番逐张区分普通自摸与荣和，计入门风、圈风及已知绝张；不预设杠后、抢杠、末张或花牌。非听牌时不推测最终番数。"])


def analyze(observation):
    fields = ("player", "seatWind", "roundWind", "concealedHand", "melds", "discards", "legalActions")
    visible = {field: deepcopy(observation[field]) for field in fields}
    for seat, group in enumerate(visible["melds"]):
        if seat != visible["player"]:
            for meld in group:
                if meld.get("kongType") == "concealed":
                    meld["tiles"] = None
    return deepcopy(_analyze(json.dumps(visible, sort_keys=True, allow_nan=False)))


if __name__ == "__main__":
    print(build_native())
