"""Local-only HTTP inference service for the pinned IJCAI kdens3 policy."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import sqlite3
import threading
from urllib.parse import parse_qs, urlsplit

from environment import make_wall
from game_store import GameStore
from ijcai_policy import IJCAIPolicy, NEW_GAME_PROFILES, load_bundle, predict_requests, profile_info
from local_game import LocalGame, StaleGame
from reference import RULESET_ID, ScoringError
from web_replay import ReplayLibrary
from coach import CoachLibrary
from human_sources import DEFAULT_DIRECTORY as HUMAN_DIRECTORY


def make_handler(bundle, model_directory=Path("artifacts/ijcai-kdens3"), store=None, golden_directory=None, human_directory=None):
    library = ReplayLibrary(store, golden_directory, human_directory)
    def policies(profiles):
        if not isinstance(profiles, (list, tuple)) or len(profiles) != 4:
            raise ValueError("存档必须包含四席策略。")
        return [IJCAIPolicy(model_directory, profile) for profile in profiles]

    def restore(record):
        return LocalGame.restore(record, policies(record.get("policyProfiles", ["ensemble"] * 4)), bundle[2])

    saved = store.get() if store else None
    game = restore(saved[0]) if saved else None
    saved_at = saved[1] if saved else None

    def snapshot():
        return dict(game.snapshot(), savedAt=saved_at) if game else None

    def archived(game_id):
        if not isinstance(game_id, str) or not game_id:
            raise ValueError("请提供对局编号。")
        if game and game_id == game.id:
            return game
        if game_id.startswith("human-"):
            return library.human.game(game_id)
        if store:
            return restore(store.get(game_id)[0])
        raise StaleGame("找不到这份对局存档。")

    def study_predict(observation):
        policy = IJCAIPolicy(model_directory)
        suggestion = policy(observation)
        return suggestion, policy.last_analysis

    coach = CoachLibrary(store, archived, study_predict, bundle[2] if bundle else None)

    lock = threading.RLock()
    directory = Path(__file__).resolve().parent
    assets = {"/play": (directory / "play.html", "text/html"),
              "/play/": (directory / "play.html", "text/html"),
              "/play.mjs": (directory / "play.mjs", "text/javascript"),
              "/tile_art.mjs": (directory / "tile_art.mjs", "text/javascript"),
              "/hand_input.mjs": (directory / "hand_input.mjs", "text/javascript"),
              "/tile-art/tiles-ivory-48806e21e8e7.png": (directory / "assets/tiles-ivory-48806e21e8e7.png", "image/png"),
              "/tiles.mjs": (directory.parent.parent / "src/mahjong/tiles.mjs", "text/javascript"),
              "/play-styles.css": (directory.parent.parent / "styles.css", "text/css")}
    for name in ("tiles", "tileCorrection", "imageRecognition", "imageCanvasAdapter"):
        assets["/src/mahjong/" + name + ".mjs"] = (directory.parent.parent / "src/mahjong" / (name + ".mjs"), "text/javascript")

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, payload, content_type="application/json", cache_control="no-store"):
            encoded = (json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()
                       if content_type == "application/json" else payload)
            self.send_response(status)
            self.send_header("Content-Type", content_type if content_type.startswith("image/") else content_type + "; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path in assets:
                path, mime = assets[url.path]
                self.reply(200, path.read_bytes(), mime,
                           "public, max-age=31536000, immutable" if mime == "image/png" else "no-store")
                return
            if url.path in ("/replays", "/replays/review", "/replays/export"):
                with lock:
                    try:
                        query = parse_qs(url.query)
                        if url.path == "/replays":
                            result = library.catalog()
                        elif url.path == "/replays/review":
                            result = dict(review=library.review(query.get("replayId", [""])[0],
                                                                int(query.get("index", ["0"])[0]),
                                                                int(query.get("seat", ["0"])[0])))
                        else:
                            result = library.export(query.get("replayId", [""])[0])
                        self.reply(200, result)
                    except (ValueError, KeyError, TypeError, IndexError, AssertionError) as error:
                        self.reply(400, dict(error=str(error)))
                    except (OSError, sqlite3.Error) as error:
                        self.reply(503, dict(error="读取牌谱失败：" + str(error)))
                return
            if url.path in ("/game", "/game/replay", "/game/review", "/games", "/coach/summary", "/coach/question", "/coach/hands", "/coach/hand"):
                with lock:
                    try:
                        if url.path == "/game":
                            self.reply(200, dict(game=snapshot()))
                        elif url.path == "/games":
                            self.reply(200, dict(games=store.list_games() if store else []))
                        elif url.path == "/coach/hands":
                            self.reply(200, dict(studies=store.list_coach_studies() if store else []))
                        elif url.path == "/coach/hand":
                            query = parse_qs(url.query)
                            self.reply(200, dict(study=coach.study(query.get("studyId", [""])[0], query.get("mode", [""])[0] == "analysis")))
                        else:
                            query = parse_qs(url.query)
                            game_id = query.get("gameId", [""])[0]
                            selected = archived(game_id)
                            if url.path == "/coach/summary":
                                result = dict(summary=coach.summary(game_id))
                            elif url.path == "/coach/question":
                                result = dict(question=coach.question(game_id, int(query.get("index", ["0"])[0])))
                            else:
                                result = (dict(review=selected.review(int(query.get("index", ["0"])[0])))
                                          if url.path == "/game/review" else selected.replay(game_id))
                            self.reply(200, result)
                    except StaleGame as error:
                        self.reply(409, dict(error=str(error)))
                    except (ValueError, KeyError, TypeError) as error:
                        self.reply(400, dict(error=str(error)))
                    except (OSError, sqlite3.Error) as error:
                        self.reply(503, dict(error="读取存档失败：" + str(error)))
                return
            if self.path not in ("/", "/health"):
                self.reply(404, dict(error="not found"))
                return
            self.reply(200, dict(status="ready", rulesetId=RULESET_ID, model=bundle[2],
                                 newGamePlayers=[profile_info(profile, bundle[2]) for profile in NEW_GAME_PROFILES],
                                 endpoints=dict(health="GET /health", predict="POST /predict", play="GET /play")))

        def do_POST(self):
            nonlocal game, saved_at
            if self.path not in ("/predict", "/game/new", "/game/action", "/game/hint", "/game/load", "/replays/import", "/coach/answer", "/coach/hand", "/coach/hand/answer"):
                self.reply(404, dict(error="not found"))
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                limit = 12 * 1024 * 1024 if self.path == "/replays/import" else 1024 * 1024
                if not 0 < length <= limit:
                    raise ValueError("请求体超出大小限制。")
                if self.headers.get_content_type() != "application/json":
                    raise ValueError("Content-Type must be application/json")
                origin = self.headers.get("Origin")
                if origin and origin != "http://" + self.headers.get("Host", ""):
                    raise ValueError("only same-origin local requests accepted")
                request = json.loads(self.rfile.read(length))
                if request.get("rulesetId") != RULESET_ID:
                    raise ValueError("rulesetId must be " + RULESET_ID)
                with lock:
                    if self.path == "/replays/import":
                        result = library.import_upload(request["filename"], request["dataBase64"])
                    elif self.path == "/coach/answer":
                        result = coach.answer(request["gameId"], request["index"], request["action"])
                    elif self.path == "/coach/hand":
                        if set(request) - {"rulesetId", "tiles", "drawnIndex", "seatWind", "roundWind"}:
                            raise ValueError("只接受已确认牌面和局面条件，不接受图片数据。")
                        result = dict(study=coach.create_study(request["tiles"], request["drawnIndex"], request.get("seatWind", 0), request.get("roundWind", 0)))
                    elif self.path == "/coach/hand/answer":
                        result = coach.answer_study(request["studyId"], request["action"])
                    elif self.path == "/predict":
                        result = dict(rulesetId=RULESET_ID, model="kdens3", revision=bundle[2]["revision"],
                                      **predict_requests(bundle, request["seatWind"], request["requests"],
                                                         request["legalActions"]))
                    else:
                        before = game.record() if game else None
                        frames = []
                        try:
                            if self.path == "/game/new":
                                game = LocalGame(make_wall(secrets.randbits(64)),
                                                 policies(NEW_GAME_PROFILES), bundle[2])
                            elif self.path == "/game/load":
                                if str(request["gameId"]).startswith("human-"):
                                    raise ValueError("公开牌谱为只读复盘，请从牌谱库进入。")
                                game = archived(request["gameId"])
                            elif game is None:
                                raise ValueError("请先新开一局。")
                            elif self.path == "/game/action":
                                game.step(request["gameId"], request["revision"], request["action"], frames)
                            else:
                                game.hint(request["gameId"], request["revision"])
                            if store:
                                saved_at = store.save(game.record())
                        except Exception:
                            game = restore(before) if before else None
                            raise
                        result = dict(game=snapshot())
                        if self.path == "/game/action":
                            result["frames"] = frames
            except StaleGame as error:
                self.reply(409, dict(error=str(error)))
                return
            except (ValueError, KeyError, TypeError, IndexError, AttributeError, NotImplementedError, ScoringError) as error:
                self.reply(400, dict(error=str(error)))
                return
            except (OSError, sqlite3.Error) as error:
                self.reply(503, dict(error="保存失败，已保留上次存档。请检查本地存储后重试。", detail=str(error)))
                return
            self.reply(200, result)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, default=Path("artifacts/ijcai-kdens3"))
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--state-db", type=Path,
                        default=Path(__file__).resolve().parents[2] / "artifacts/mcr-games/games.sqlite3")
    parser.add_argument("--golden-dir", type=Path,
                        default=Path(__file__).resolve().parents[2] / "artifacts/mcr-botzone-golden")
    parser.add_argument("--human-dir", type=Path, default=HUMAN_DIRECTORY)
    args = parser.parse_args()
    bundle = load_bundle(str(args.model_dir.resolve()))
    server = ThreadingHTTPServer(("127.0.0.1", args.port),
                                 make_handler(bundle, args.model_dir.resolve(), GameStore(args.state_db), args.golden_dir, args.human_dir))
    print("IJCAI kdens3 ready: http://127.0.0.1:{}/play".format(args.port), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
