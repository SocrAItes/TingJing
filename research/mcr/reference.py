"""Offline MCR scoring boundary for TingJing (JSON Lines in/out)."""

import json
import sys
from functools import lru_cache
from importlib import metadata


RULESET_ID = "mcr-botzone"
ENGINE_VERSION = "1.3.0"
PLAYER_OFFERS = {"left": 1, "opposite": 2, "right": 3}


class ScoringError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(condition, message):
    if not condition:
        raise ScoringError("INVALID_INPUT", message)


def integer(value, low, high, field):
    require(type(value) is int and low <= value <= high,
            "{} must be an integer in {}..{}".format(field, low, high))
    return value


def tile_code(tile):
    """TingJing: wan, tong, suo, winds, dragons (not Botzone suit order)."""
    integer(tile, 0, 33, "tile")
    if tile < 27:
        return ("W", "B", "T")[tile // 9] + str(tile % 9 + 1)
    return "F" + str(tile - 26) if tile < 31 else "J" + str(tile - 30)


def convert_meld(meld, counts):
    require(isinstance(meld, dict), "each selfMelds item must be an object")
    require(meld.get("owner", "self") == "self", "selfMelds may only contain self melds")
    kind = meld.get("type")
    require(kind in ("chow", "pong", "kong"), "unsupported meld type")
    tiles = meld.get("tiles")
    require(isinstance(tiles, list) and len(tiles) == (4 if kind == "kong" else 3),
            "meld has the wrong tile count")
    for tile in tiles:
        integer(tile, 0, 33, "meld tile")
        counts[tile] += 1
    ordered = sorted(tiles)
    if kind == "chow":
        require(ordered[0] < 27 and ordered[0] // 9 == ordered[2] // 9
                and ordered == list(range(ordered[0], ordered[0] + 3)),
                "chow must contain three consecutive tiles in one suit")
        require(meld.get("fromPlayer") == "left", "chow must come from left")
        claimed = integer(meld.get("claimedTile"), 0, 33, "chow claimedTile")
        require(claimed in ordered, "claimedTile must belong to the chow")
        offer = ordered.index(claimed) + 1
        middle = ordered[1]
    else:
        require(len(set(tiles)) == 1, "pong/kong must contain identical tiles")
        middle = tiles[0]
        kong_type = meld.get("kongType") if kind == "kong" else None
        if kind == "kong":
            require(kong_type in ("melded", "concealed", "added"), "invalid kongType")
        if kong_type == "concealed":
            require(meld.get("fromPlayer") is None, "concealed kong has no offering player")
            offer = 0
        else:
            require(meld.get("fromPlayer") in tuple(PLAYER_OFFERS), "meld requires fromPlayer")
            offer = PLAYER_OFFERS[meld["fromPlayer"]]
    expected_open = not (kind == "kong" and meld.get("kongType") == "concealed")
    if "open" in meld:
        require(type(meld["open"]) is bool and meld["open"] == expected_open,
                "meld open flag conflicts with its type")
    return ({"chow": "CHI", "pong": "PENG", "kong": "GANG"}[kind],
            tile_code(middle), offer)


def engine_arguments(request):
    require(isinstance(request, dict), "request must be an object")
    require(type(request.get("schemaVersion")) is int and request["schemaVersion"] == 1,
            "schemaVersion must be 1")
    require(request.get("rulesetId") == RULESET_ID, "rulesetId must be " + RULESET_ID)
    hand = request.get("concealedHand")
    require(isinstance(hand, list) and len(hand) == 34, "concealedHand must contain 34 counts")
    for count in hand:
        integer(count, 0, 4, "concealedHand count")
    melds = request.get("selfMelds")
    require(isinstance(melds, list) and len(melds) <= 4, "selfMelds must contain 0..4 melds")
    require(sum(hand) == 14 - 3 * len(melds), "concealedHand must include the winning tile")
    winning_tile = integer(request.get("winningTile"), 0, 33, "winningTile")
    require(hand[winning_tile] > 0, "winningTile must be present in concealedHand")
    counts = hand.copy()
    pack = tuple(convert_meld(meld, counts) for meld in melds)
    require(all(count <= 4 for count in counts), "hand and melds contain more than four copies")
    context = request.get("context")
    require(isinstance(context, dict), "context is required")
    require(context.get("winBy") in ("selfDraw", "discard"), "context.winBy must be selfDraw/discard")
    for flag in ("is4thTile", "isAboutKong", "isWallLast"):
        require(type(context.get(flag)) is bool, "context.{} must be boolean".format(flag))
    seat = integer(context.get("seatWind"), 0, 3, "context.seatWind")
    round_wind = integer(context.get("roundWind"), 0, 3, "context.roundWind")
    flowers = integer(context.get("flowerCount"), 0, 8, "context.flowerCount")
    concealed = hand.copy()
    concealed[winning_tile] -= 1
    return dict(
        pack=pack,
        hand=tuple(tile_code(tile) for tile, count in enumerate(concealed) for _ in range(count)),
        winTile=tile_code(winning_tile), flowerCount=flowers,
        isSelfDrawn=context["winBy"] == "selfDraw",
        is4thTile=context["is4thTile"], isAboutKong=context["isAboutKong"],
        isWallLast=context["isWallLast"], seatWind=seat, prevalentWind=round_wind,
        verbose=True,
    )


@lru_cache(maxsize=1)
def load_engine():
    try:
        version = metadata.version("PyMahjongGB")
        from MahjongGB import MahjongFanCalculator
    except (metadata.PackageNotFoundError, ImportError) as error:
        raise ScoringError("ENGINE_UNAVAILABLE", "Install research/mcr/requirements.txt") from error
    if version != ENGINE_VERSION:
        raise ScoringError("ENGINE_VERSION_MISMATCH", "Expected PyMahjongGB " + ENGINE_VERSION)
    return MahjongFanCalculator


def score_hand(request):
    """Score one complete hand; errors are distinct from a valid non-winning hand."""
    result = dict(schemaVersion=1, rulesetId=RULESET_ID,
                  engine=dict(name="PyMahjongGB", requiredVersion=ENGINE_VERSION))
    try:
        arguments = engine_arguments(request)
        calculator = load_engine()
        result["engine"]["version"] = ENGINE_VERSION
        try:
            fans = calculator(**arguments)
        except TypeError as error:
            if str(error) != "ERROR_NOT_WIN":
                raise ScoringError("ENGINE_ERROR", str(error)) from error
            return dict(result, ok=True, isWinning=False, isLegalWin=False,
                        totalFan=0, qualifyingFan=0, minimumFan=8, patterns=[], reason="NOT_WINNING")
        patterns = [dict(fan=fan, count=count, name=name, nameEn=name_en, total=fan * count)
                    for fan, count, name, name_en in fans]
        total = sum(pattern["total"] for pattern in patterns)
        qualifying = total - arguments["flowerCount"]
        return dict(result, ok=True, isWinning=True, isLegalWin=qualifying >= 8,
                    totalFan=total, qualifyingFan=qualifying, minimumFan=8, patterns=patterns,
                    reason="LEGAL_WIN" if qualifying >= 8 else "BELOW_MINIMUM_FAN")
    except ScoringError as error:
        return dict(result, ok=False, error=dict(code=error.code, message=str(error)))


def reject_constant(value):
    raise ValueError("Non-JSON number: " + value)


def main():
    failed = False
    for line_number, line in enumerate(sys.stdin, 1):
        if not line.strip():
            continue
        try:
            request = json.loads(line, parse_constant=reject_constant)
            result = score_hand(request)
        except (json.JSONDecodeError, ValueError) as error:
            result = dict(ok=False, error=dict(code="INVALID_JSON", message=str(error)))
        failed = failed or not result["ok"]
        print(json.dumps(dict(result, line=line_number), ensure_ascii=False, allow_nan=False))
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
