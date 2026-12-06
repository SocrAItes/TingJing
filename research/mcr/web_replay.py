"""Read-only browser replay library, separate from resumable human games."""

import base64
import binascii
from collections import Counter
from copy import deepcopy
import gzip
import hashlib
import io
from pathlib import Path
import zlib

from botzone_json import import_record, normalize, parse_records, read_records
from dataset import fingerprint
from differential import Difference
from environment import MahjongEnvironment
from fetch_botzone import GOLDEN_NAME, REVISION, verify
from human_library import HumanLibrary
from human_styles import STYLES


MAX_UPLOAD = 8 * 1024 * 1024
MAX_GAMES = 250


def player_names(players):
    names = ["牌谱玩家"] * 4
    if isinstance(players, list):
        for index, player in enumerate(players[:4]):
            seat = player.get("seat", index) if isinstance(player, dict) else index
            name = player.get("name", "牌谱玩家") if isinstance(player, dict) else player
            if type(seat) is int and 0 <= seat < 4 and isinstance(name, str):
                names[seat] = name[:80]
    return names


def metadata(replay_id, record, source, filename=None):
    tags = record.get("tags", [])
    if not isinstance(tags, list) or len(tags) > 32 or any(not isinstance(tag, str) or len(tag) > 64 for tag in tags):
        raise ValueError("牌谱标签格式无效。")
    return dict(replayId=replay_id, gameId=str(record["game_id"])[:100], source=source,
                filename=filename, tags=tags, players=player_names(record.get("players")),
                scores=record.get("expected", {}).get("scores"))


class ReplayLibrary:
    def __init__(self, store, golden_directory=None, human_directory=None):
        self.store = store
        self.golden = {}
        self.cache = {}
        self.golden_error = None
        self.human = HumanLibrary(human_directory)
        if golden_directory is not None:
            try:
                verify(golden_directory)
                records = read_records(Path(golden_directory) / GOLDEN_NAME)
                self.golden = {"golden-" + record["game_id"]: record for record in records}
            except (OSError, ValueError, KeyError) as error:
                self.golden_error = "边界案例暂不可用：" + str(error)

    def catalog(self):
        games = [metadata(replay_id, record, "golden") for replay_id, record in self.golden.items()]
        imported = self.store.list_replays() if self.store else []
        games = self.human.catalog() + imported + games
        return dict(games=games, goldenCount=len(self.golden), importedCount=len(imported),
                    humanCount=len(self.human.games), humanError=self.human.error, humanRejected=self.human.rejected,
                    humanPlayers=deepcopy(self.human.players), humanStyles=dict(STYLES),
                    goldenError=self.golden_error, revision=REVISION,
                    tags=dict(Counter(tag for game in games for tag in set(game["tags"]))))

    def import_upload(self, filename, encoded):
        if not self.store:
            raise ValueError("本地牌谱存储尚未启用。")
        if not isinstance(filename, str) or len(filename) > 160 or not filename.lower().endswith((".json", ".jsonl", ".json.gz", ".jsonl.gz")):
            raise ValueError("请选择 JSON、JSONL 或 gzip 压缩牌谱。")
        if not isinstance(encoded, str) or len(encoded) > (MAX_UPLOAD + 2) // 3 * 4:
            raise ValueError("牌谱文件不得超过 8 MiB。")
        try:
            data = base64.b64decode(encoded, validate=True)
            if len(data) > MAX_UPLOAD:
                raise ValueError("牌谱文件不得超过 8 MiB。")
            source_hash = hashlib.sha256(data).hexdigest()
            if filename.lower().endswith(".gz"):
                with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
                    data = stream.read(MAX_UPLOAD + 1)
                if len(data) > MAX_UPLOAD:
                    raise ValueError("解压后的牌谱不得超过 8 MiB。")
            records = parse_records(data.decode("utf-8-sig"))
        except (UnicodeError, binascii.Error, OSError, EOFError, zlib.error) as error:
            raise ValueError("无法读取牌谱文件：" + str(error)) from error
        if not 1 <= len(records) <= MAX_GAMES:
            raise ValueError("每次请导入 1～250 局完整牌谱。")
        batch = {}
        for index, record in enumerate(records):
            try:
                canonical = normalize(record)
                replay, _ = import_record(canonical)
                replay_id = "import-" + fingerprint([replay["gameId"], replay["wall"], replay["roundWind"], replay["actions"]])[:32]
                info = metadata(replay_id, canonical, "imported", filename)
                info["scores"] = replay["result"]["scores"]
                batch[replay_id] = dict(metadata=info, sourceRecord=canonical, sourceSha256=source_hash)
            except (ValueError, KeyError, TypeError, IndexError, AssertionError) as error:
                detail = ("事件 {}，字段 {}".format(error.details.get("turn", "终局"), error.details["field"])
                          if isinstance(error, Difference) else str(error))
                raise ValueError("第 {} 局校验失败：{}；本批未导入。".format(index + 1, detail)) from error
        added = self.store.save_replays(list(batch.values()))
        return dict(added=added, duplicates=len(records) - added, replayIds=list(batch))

    def _load(self, replay_id):
        if not isinstance(replay_id, str):
            raise ValueError("请提供牌谱编号。")
        if replay_id not in self.cache:
            if replay_id in self.golden:
                record = self.golden[replay_id]
                info = metadata(replay_id, record, "golden")
            else:
                if not self.store:
                    raise ValueError("找不到这份牌谱。")
                saved = self.store.get_replay(replay_id)
                record, info = saved["sourceRecord"], saved["metadata"]
            replay, _ = import_record(record)
            self.cache[replay_id] = (record, replay, info)
        return self.cache[replay_id]

    def review(self, replay_id, index=0, seat=0):
        if isinstance(replay_id, str) and replay_id.startswith("human-"):
            return self.human.game(replay_id).frame(index, seat)
        record, replay, info = self._load(replay_id)
        if type(index) is not int or not 0 <= index <= len(replay["actions"]):
            raise ValueError("牌谱步骤超出范围。")
        if type(seat) is not int or not 0 <= seat < 4:
            raise ValueError("视角必须为东、南、西、北之一。")
        env = MahjongEnvironment(replay["wall"], replay["roundWind"])
        for moves in replay["actions"][:index]:
            env.step(moves)
        moves = replay["actions"][index] if index < len(replay["actions"]) else {}
        return dict(kind="external", replayId=replay_id, gameId=replay["gameId"], index=index,
                    total=len(replay["actions"]), revision=index, seat=seat,
                    observation=env.observation(seat), suggestion=None, actualAction=None,
                    reveal=dict(hands=deepcopy(env.hands), melds=deepcopy(env.melds)) if env.result else None,
                    actualActions=[dict(player=player, action=deepcopy(action)) for player, action in moves.items()],
                    source=deepcopy(info))

    def export(self, replay_id):
        if isinstance(replay_id, str) and replay_id.startswith("human-"):
            return self.human.game(replay_id).replay(replay_id)
        return deepcopy(self._load(replay_id)[0])
