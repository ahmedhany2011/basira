"""SQLite schema and the data layer for the BASIRA engine.

The rest of the engine only talks to :class:`Database`; no module outside this
file builds SQL.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence

from .models import (
    Attempt,
    Concept,
    ConceptRelation,
    ErrorRecord,
    LearningPathRecord,
    MasteryRecord,
    Question,
    RecommendationRecord,
    Student,
)

SCHEMA_PATH = Path(__file__).with_name("schema.sql")
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "basira.sqlite3"


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def to_iso(moment: Optional[datetime] = None) -> str:
    moment = moment or utc_now()
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def parse_iso(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)


class Database:
    """Thin, explicit data layer over a single SQLite file."""

    def __init__(self, path: Any = ":memory:", initialize: bool = True):
        self.path = str(path)
        self.conn = sqlite3.connect(self.path, detect_types=0, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        if self.path != ":memory:":
            self.conn.execute("PRAGMA journal_mode = WAL")
        if initialize:
            self.initialize()

    # -- lifecycle ---------------------------------------------------------
    def initialize(self) -> None:
        self.conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))

    def close(self) -> None:
        self.conn.close()

    def __enter__(self) -> "Database":
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()

    def _exec(self, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
        return self.conn.execute(sql, params)

    def _one(self, sql: str, params: Sequence[Any] = ()) -> Optional[sqlite3.Row]:
        return self._exec(sql, params).fetchone()

    def _all(self, sql: str, params: Sequence[Any] = ()) -> list:
        return self._exec(sql, params).fetchall()

    # -- students ----------------------------------------------------------
    def create_student(
        self,
        external_id: str,
        name: str,
        grade: str = "first_secondary",
        now: Optional[datetime] = None,
    ) -> Student:
        stamp = to_iso(now)
        cur = self._exec(
            "INSERT INTO students (external_id, name, grade, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (external_id, name, grade, stamp, stamp),
        )
        return self.get_student(int(cur.lastrowid))  # type: ignore[arg-type]

    def get_student(self, student_id: int) -> Student:
        row = self._one("SELECT * FROM students WHERE id = ?", (student_id,))
        if row is None:
            raise LookupError(f"student {student_id} not found")
        return Student.from_row(row)

    def get_student_by_external_id(self, external_id: str) -> Optional[Student]:
        row = self._one("SELECT * FROM students WHERE external_id = ?", (external_id,))
        return Student.from_row(row) if row else None

    def get_or_create_student(self, external_id: str, name: str, grade: str = "first_secondary") -> Student:
        existing = self.get_student_by_external_id(external_id)
        if existing:
            return existing
        return self.create_student(external_id=external_id, name=name, grade=grade)

    def list_students(self) -> list:
        return [Student.from_row(r) for r in self._all("SELECT * FROM students ORDER BY id")]

    # -- concepts ----------------------------------------------------------
    def create_concept(
        self,
        concept_id: str,
        slug: str,
        name_ar: str,
        name_en: str,
        description_ar: str = "",
        difficulty: int = 2,
        sort_order: int = 100,
    ) -> Concept:
        self._exec(
            "INSERT INTO concepts (id, slug, name_ar, name_en, description_ar, difficulty, sort_order)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (concept_id, slug, name_ar, name_en, description_ar, difficulty, sort_order),
        )
        return self.get_concept(concept_id)

    def get_concept(self, concept_id: str) -> Concept:
        row = self._one("SELECT * FROM concepts WHERE id = ? OR slug = ?", (concept_id, concept_id))
        if row is None:
            raise LookupError(f"concept {concept_id} not found")
        return Concept.from_row(row)

    def list_concepts(self) -> list:
        return [Concept.from_row(r) for r in self._all("SELECT * FROM concepts ORDER BY sort_order, id")]

    def create_relation(self, concept_id: str, prerequisite_id: str, strength: float = 1.0) -> ConceptRelation:
        self._exec(
            "INSERT INTO concept_relations (concept_id, prerequisite_id, strength) VALUES (?, ?, ?)",
            (concept_id, prerequisite_id, strength),
        )
        return ConceptRelation(concept_id=concept_id, prerequisite_id=prerequisite_id, strength=strength)

    def list_relations(self) -> list:
        return [
            ConceptRelation.from_row(r)
            for r in self._all("SELECT * FROM concept_relations ORDER BY concept_id, prerequisite_id")
        ]

    # -- questions ---------------------------------------------------------
    def create_question(self, question: Question) -> Question:
        self._exec(
            "INSERT INTO questions (id, concept_id, prompt_ar, answer_type, correct_answer,"
            " difficulty, hint_ar, solution_steps, expression, options, traps, source, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                question.id,
                question.concept_id,
                question.prompt_ar,
                question.answer_type,
                question.correct_answer,
                question.difficulty,
                question.hint_ar,
                json.dumps([s.to_dict() for s in question.solution_steps], ensure_ascii=False),
                question.expression,
                json.dumps(list(question.options), ensure_ascii=False),
                json.dumps([t.to_dict() for t in question.traps], ensure_ascii=False),
                question.source,
                question.created_at or to_iso(),
            ),
        )
        self.link_question_concept(question.id, question.concept_id, is_primary=True)
        return self.get_question(question.id)

    def link_question_concept(
        self, question_id: str, concept_id: str, is_primary: bool = False, weight: float = 1.0
    ) -> None:
        self._exec(
            "INSERT OR REPLACE INTO question_concepts (question_id, concept_id, is_primary, weight)"
            " VALUES (?, ?, ?, ?)",
            (question_id, concept_id, 1 if is_primary else 0, weight),
        )

    def get_question(self, question_id: str) -> Question:
        row = self._one("SELECT * FROM questions WHERE id = ?", (question_id,))
        if row is None:
            raise LookupError(f"question {question_id} not found")
        return Question.from_row(row)

    def list_questions(
        self,
        concept_id: Optional[str] = None,
        difficulty: Optional[int] = None,
        limit: Optional[int] = None,
    ) -> list:
        sql = "SELECT * FROM questions"
        clauses, params = [], []
        if concept_id is not None:
            clauses.append("concept_id = ?")
            params.append(concept_id)
        if difficulty is not None:
            clauses.append("difficulty = ?")
            params.append(difficulty)
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY concept_id, difficulty, id"
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        return [Question.from_row(r) for r in self._all(sql, params)]

    def list_question_concepts(self, question_id: Optional[str] = None) -> list:
        if question_id is None:
            return self._all("SELECT * FROM question_concepts ORDER BY question_id, concept_id")
        return self._all(
            "SELECT * FROM question_concepts WHERE question_id = ? ORDER BY is_primary DESC", (question_id,)
        )

    def count_questions(self) -> int:
        row = self._one("SELECT COUNT(*) AS n FROM questions")
        return int(row["n"]) if row else 0

    # -- attempts ----------------------------------------------------------
    def create_attempt(
        self,
        student_id: int,
        question_id: str,
        submitted_answer: str,
        submitted_steps: Iterable[dict],
        is_correct: bool,
        time_spent_seconds: Optional[int] = None,
        now: Optional[datetime] = None,
    ) -> Attempt:
        cur = self._exec(
            "INSERT INTO attempts (student_id, question_id, submitted_answer, submitted_steps,"
            " is_correct, time_spent_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                student_id,
                question_id,
                submitted_answer,
                json.dumps(list(submitted_steps), ensure_ascii=False),
                1 if is_correct else 0,
                time_spent_seconds,
                to_iso(now),
            ),
        )
        return self.get_attempt(int(cur.lastrowid))  # type: ignore[arg-type]

    def get_attempt(self, attempt_id: int) -> Attempt:
        row = self._one("SELECT * FROM attempts WHERE id = ?", (attempt_id,))
        if row is None:
            raise LookupError(f"attempt {attempt_id} not found")
        return Attempt.from_row(row)

    def list_attempts(self, student_id: int, limit: int = 50) -> list:
        rows = self._all(
            "SELECT * FROM attempts WHERE student_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
            (student_id, limit),
        )
        return [Attempt.from_row(r) for r in rows]

    def count_attempts(self, student_id: int, concept_id: Optional[str] = None) -> int:
        if concept_id is None:
            row = self._one("SELECT COUNT(*) AS n FROM attempts WHERE student_id = ?", (student_id,))
        else:
            row = self._one(
                "SELECT COUNT(*) AS n FROM attempts a JOIN questions q ON q.id = a.question_id"
                " WHERE a.student_id = ? AND q.concept_id = ?",
                (student_id, concept_id),
            )
        return int(row["n"]) if row else 0

    def recent_question_ids(self, student_id: int, limit: int = 5) -> list:
        rows = self._all(
            "SELECT question_id FROM attempts WHERE student_id = ?"
            " ORDER BY created_at DESC, id DESC LIMIT ?",
            (student_id, limit),
        )
        return [r["question_id"] for r in rows]

    def correct_question_ids(self, student_id: int) -> list:
        rows = self._all(
            "SELECT DISTINCT question_id FROM attempts WHERE student_id = ? AND is_correct = 1",
            (student_id,),
        )
        return [r["question_id"] for r in rows]

    def question_attempt_counts(self, student_id: int) -> dict:
        rows = self._all(
            "SELECT question_id, COUNT(*) AS n FROM attempts WHERE student_id = ?"
            " GROUP BY question_id",
            (student_id,),
        )
        return {r["question_id"]: int(r["n"]) for r in rows}

    def concept_attempt_stats(self, student_id: int, concept_id: str) -> dict:
        row = self._one(
            "SELECT COUNT(*) AS attempts, COALESCE(SUM(a.is_correct), 0) AS correct"
            " FROM attempts a JOIN questions q ON q.id = a.question_id"
            " WHERE a.student_id = ? AND q.concept_id = ?",
            (student_id, concept_id),
        )
        attempts = int(row["attempts"]) if row else 0
        correct = int(row["correct"]) if row else 0
        return {"attempts": attempts, "correct": correct}

    # -- error records -----------------------------------------------------
    def create_error_record(
        self,
        attempt_id: int,
        student_id: int,
        concept_id: str,
        error_code: str,
        confidence: float,
        step_index: Optional[int] = None,
        source: str = "",
        evidence: str = "",
        note: str = "",
        now: Optional[datetime] = None,
    ) -> ErrorRecord:
        cur = self._exec(
            "INSERT INTO error_records (attempt_id, student_id, concept_id, error_code, confidence,"
            " step_index, source, evidence, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                attempt_id,
                student_id,
                concept_id,
                error_code,
                float(confidence),
                step_index,
                source,
                evidence,
                note,
                to_iso(now),
            ),
        )
        return self.get_error_record(int(cur.lastrowid))  # type: ignore[arg-type]

    def get_error_record(self, record_id: int) -> ErrorRecord:
        row = self._one("SELECT * FROM error_records WHERE id = ?", (record_id,))
        if row is None:
            raise LookupError(f"error record {record_id} not found")
        return ErrorRecord.from_row(row)

    def list_error_records(self, student_id: int, concept_id: Optional[str] = None, limit: int = 100) -> list:
        if concept_id is None:
            rows = self._all(
                "SELECT * FROM error_records WHERE student_id = ? ORDER BY id DESC LIMIT ?",
                (student_id, limit),
            )
        else:
            rows = self._all(
                "SELECT * FROM error_records WHERE student_id = ? AND concept_id = ?"
                " ORDER BY id DESC LIMIT ?",
                (student_id, concept_id, limit),
            )
        return [ErrorRecord.from_row(r) for r in rows]

    def error_code_counts(self, student_id: int) -> dict:
        rows = self._all(
            "SELECT error_code, COUNT(*) AS n FROM error_records WHERE student_id = ? GROUP BY error_code",
            (student_id,),
        )
        return {r["error_code"]: int(r["n"]) for r in rows}

    def recent_error_codes(self, student_id: int, concept_id: Optional[str] = None, limit: int = 5) -> list:
        records = self.list_error_records(student_id, concept_id=concept_id, limit=limit)
        return [r.error_code for r in records]

    def concept_error_streak(self, student_id: int, concept_id: str) -> int:
        """How many of the most recent attempts on a concept carried an error."""
        rows = self._all(
            "SELECT a.id, a.is_correct FROM attempts a JOIN questions q ON q.id = a.question_id"
            " WHERE a.student_id = ? AND q.concept_id = ? ORDER BY a.id DESC LIMIT 10",
            (student_id, concept_id),
        )
        streak = 0
        for row in rows:
            if row["is_correct"]:
                break
            streak += 1
        return streak

    # -- mastery -----------------------------------------------------------
    def get_mastery_row(self, student_id: int, concept_id: str) -> Optional[MasteryRecord]:
        row = self._one(
            "SELECT * FROM mastery WHERE student_id = ? AND concept_id = ?", (student_id, concept_id)
        )
        return MasteryRecord.from_row(row) if row else None

    def list_mastery(self, student_id: int) -> list:
        rows = self._all(
            "SELECT * FROM mastery WHERE student_id = ? ORDER BY concept_id", (student_id,)
        )
        return [MasteryRecord.from_row(r) for r in rows]

    def upsert_mastery(
        self,
        student_id: int,
        concept_id: str,
        score: float,
        attempts_count: int,
        correct_count: int,
        last_practiced_at: Optional[str],
        now: Optional[datetime] = None,
    ) -> MasteryRecord:
        score = max(0.0, min(1.0, float(score)))
        self._exec(
            "INSERT INTO mastery (student_id, concept_id, score, attempts_count, correct_count,"
            " last_practiced_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(student_id, concept_id) DO UPDATE SET"
            " score = excluded.score, attempts_count = excluded.attempts_count,"
            " correct_count = excluded.correct_count, last_practiced_at = excluded.last_practiced_at,"
            " updated_at = excluded.updated_at",
            (student_id, concept_id, score, attempts_count, correct_count, last_practiced_at, to_iso(now)),
        )
        record = self.get_mastery_row(student_id, concept_id)
        assert record is not None
        return record

    # -- learning paths ----------------------------------------------------
    def next_path_version(self, student_id: int) -> int:
        row = self._one(
            "SELECT COALESCE(MAX(version), 0) AS v FROM learning_paths WHERE student_id = ?",
            (student_id,),
        )
        return int(row["v"]) + 1 if row else 1

    def create_learning_path(
        self,
        student_id: int,
        status: str = "active",
        notes: str = "",
        now: Optional[datetime] = None,
        version: Optional[int] = None,
    ) -> LearningPathRecord:
        version = version if version is not None else self.next_path_version(student_id)
        stamp = to_iso(now)
        cur = self._exec(
            "INSERT INTO learning_paths (student_id, version, status, created_at, updated_at, notes)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (student_id, version, status, stamp, stamp, notes),
        )
        return self.get_learning_path(int(cur.lastrowid))  # type: ignore[arg-type]

    def get_learning_path(self, path_id: int) -> LearningPathRecord:
        row = self._one("SELECT * FROM learning_paths WHERE id = ?", (path_id,))
        if row is None:
            raise LookupError(f"learning path {path_id} not found")
        return LearningPathRecord.from_row(row)

    def list_learning_paths(self, student_id: int) -> list:
        rows = self._all(
            "SELECT * FROM learning_paths WHERE student_id = ? ORDER BY version", (student_id,)
        )
        return [LearningPathRecord.from_row(r) for r in rows]

    def get_active_path(self, student_id: int) -> Optional[LearningPathRecord]:
        row = self._one(
            "SELECT * FROM learning_paths WHERE student_id = ? AND status = 'active'"
            " ORDER BY version DESC LIMIT 1",
            (student_id,),
        )
        return LearningPathRecord.from_row(row) if row else None

    def supersede_paths(self, student_id: int, now: Optional[datetime] = None) -> int:
        cur = self._exec(
            "UPDATE learning_paths SET status = 'superseded', updated_at = ?"
            " WHERE student_id = ? AND status = 'active'",
            (to_iso(now), student_id),
        )
        return cur.rowcount

    def complete_path(self, path_id: int, now: Optional[datetime] = None) -> None:
        self._exec(
            "UPDATE learning_paths SET status = 'completed', updated_at = ? WHERE id = ?",
            (to_iso(now), path_id),
        )

    # -- recommendations ---------------------------------------------------
    def create_recommendation(
        self,
        path_id: int,
        position: int,
        concept_id: str,
        reason_code: str,
        reason_text: str = "",
        target_mastery: float = 0.75,
        recommended_questions: int = 3,
        question_ids: Iterable[str] = (),
        status: str = "pending",
        now: Optional[datetime] = None,
    ) -> RecommendationRecord:
        cur = self._exec(
            "INSERT INTO recommendations (path_id, position, concept_id, reason_code, reason_text,"
            " target_mastery, recommended_questions, question_ids, status, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                path_id,
                position,
                concept_id,
                reason_code,
                reason_text,
                float(target_mastery),
                int(recommended_questions),
                json.dumps(list(question_ids), ensure_ascii=False),
                status,
                to_iso(now),
            ),
        )
        return self.get_recommendation(int(cur.lastrowid))  # type: ignore[arg-type]

    def get_recommendation(self, recommendation_id: int) -> RecommendationRecord:
        row = self._one("SELECT * FROM recommendations WHERE id = ?", (recommendation_id,))
        if row is None:
            raise LookupError(f"recommendation {recommendation_id} not found")
        return RecommendationRecord.from_row(row)

    def list_recommendations(self, path_id: int) -> list:
        rows = self._all(
            "SELECT * FROM recommendations WHERE path_id = ? ORDER BY position", (path_id,)
        )
        return [RecommendationRecord.from_row(r) for r in rows]

    def update_recommendation_status(self, recommendation_id: int, status: str) -> None:
        self._exec("UPDATE recommendations SET status = ? WHERE id = ?", (status, recommendation_id))

    # -- misc --------------------------------------------------------------
    def table_names(self) -> list:
        rows = self._all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        return [r["name"] for r in rows]

    def count_rows(self, table: str) -> int:
        row = self._one(f"SELECT COUNT(*) AS n FROM {table}")  # noqa: S608 - table from fixed callers
        return int(row["n"]) if row else 0
