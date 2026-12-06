"""Transactional local game records; JSON data only, no serialized Python objects."""

from contextlib import closing
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3


class GameStore:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(str(self.path))) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS games (game_id TEXT PRIMARY KEY, saved_at TEXT NOT NULL, record TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS replays (replay_id TEXT PRIMARY KEY, imported_at TEXT NOT NULL, record TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS coach_attempts (game_id TEXT NOT NULL, question_id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (game_id, question_id))")
            db.execute("CREATE TABLE IF NOT EXISTS coach_studies (study_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, record TEXT NOT NULL)")

    def save_coach_study(self, record):
        created_at = datetime.now(timezone.utc).isoformat()
        with closing(sqlite3.connect(str(self.path))) as db, db:
            db.execute("INSERT INTO coach_studies VALUES (?, ?, ?)", (record["studyId"], created_at, json.dumps(record, ensure_ascii=False, allow_nan=False)))
        return created_at

    def get_coach_study(self, study_id):
        with closing(sqlite3.connect(str(self.path))) as db:
            row = db.execute("SELECT record FROM coach_studies WHERE study_id = ?", (study_id,)).fetchone()
        if row is None:
            raise ValueError("找不到这份手牌练习。")
        return json.loads(row[0])

    def list_coach_studies(self):
        with closing(sqlite3.connect(str(self.path))) as db:
            rows = db.execute("SELECT study_id, created_at FROM coach_studies ORDER BY created_at DESC LIMIT 30").fetchall()
        return [dict(studyId=study_id, createdAt=created_at, attempt=self.coach_attempts(study_id).get("hand")) for study_id, created_at in rows]

    def coach_attempts(self, game_id):
        with closing(sqlite3.connect(str(self.path))) as db:
            rows = db.execute("SELECT question_id, record FROM coach_attempts WHERE game_id = ?", (game_id,)).fetchall()
        return {key: json.loads(record) for key, record in rows}

    def save_coach_attempt(self, game_id, question_id, action, status, assessment=None):
        with closing(sqlite3.connect(str(self.path))) as db, db:
            old = db.execute("SELECT record FROM coach_attempts WHERE game_id = ? AND question_id = ?", (game_id, question_id)).fetchone()
            attempts = json.loads(old[0])["attempts"] + 1 if old else 1
            record = dict(action=action, status=status, attempts=attempts, savedAt=datetime.now(timezone.utc).isoformat())
            if assessment is not None:
                record["assessment"] = assessment
            db.execute("INSERT OR REPLACE INTO coach_attempts VALUES (?, ?, ?)",
                       (game_id, question_id, json.dumps(record, ensure_ascii=False, allow_nan=False)))
        return record

    def save(self, record):
        encoded = json.dumps(record, ensure_ascii=False, allow_nan=False)
        saved_at = datetime.now(timezone.utc).isoformat()
        with closing(sqlite3.connect(str(self.path))) as db, db:
            db.execute("INSERT OR REPLACE INTO games VALUES (?, ?, ?)", (record["gameId"], saved_at, encoded))
            db.execute("INSERT OR REPLACE INTO settings VALUES ('current', ?)", (record["gameId"],))
        return saved_at

    def get(self, game_id=None):
        with closing(sqlite3.connect(str(self.path))) as db:
            if game_id is None:
                current = db.execute("SELECT value FROM settings WHERE key = 'current'").fetchone()
                if current is None:
                    return None
                game_id = current[0]
            row = db.execute("SELECT record, saved_at FROM games WHERE game_id = ?", (game_id,)).fetchone()
            if row is None:
                raise ValueError("找不到这份对局存档。")
            return json.loads(row[0]), row[1]

    def list_games(self):
        with closing(sqlite3.connect(str(self.path))) as db:
            rows = db.execute("SELECT game_id, saved_at, record FROM games ORDER BY saved_at DESC").fetchall()
        games = []
        for game_id, saved_at, encoded in rows:
            record = json.loads(encoded)
            result = record["result"]
            games.append(dict(gameId=game_id, savedAt=saved_at, finished=result is not None,
                              decisions=len(record["decisions"]), scores=result["scores"] if result else None))
        return games

    def save_replays(self, records):
        """Import an entire validated batch without changing the current table."""
        imported_at = datetime.now(timezone.utc).isoformat()
        added = 0
        with closing(sqlite3.connect(str(self.path))) as db, db:
            for record in records:
                encoded = json.dumps(record, ensure_ascii=False, allow_nan=False)
                added += db.execute("INSERT OR IGNORE INTO replays VALUES (?, ?, ?)",
                                    (record["metadata"]["replayId"], imported_at, encoded)).rowcount
        return added

    def list_replays(self):
        with closing(sqlite3.connect(str(self.path))) as db:
            rows = db.execute("SELECT imported_at, record FROM replays ORDER BY imported_at DESC, replay_id").fetchall()
        return [dict(json.loads(record)["metadata"], importedAt=imported_at) for imported_at, record in rows]

    def get_replay(self, replay_id):
        with closing(sqlite3.connect(str(self.path))) as db:
            row = db.execute("SELECT record FROM replays WHERE replay_id = ?", (replay_id,)).fetchone()
        if row is None:
            raise ValueError("找不到这份牌谱。")
        return json.loads(row[0])
