"""Mastery scoring with forgetting.

A mastery score is a number in [0, 1] per student and concept. It moves toward
1 on a correct answer and toward 0 on a wrong one, by a learning rate that
shrinks as the student practises. Between practice sessions the score decays
exponentially, so a skill left alone for a month reads lower than it did.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from .db import Database, parse_iso, to_iso

BASE_ALPHA = 0.35
MIN_ALPHA = 0.12
ALPHA_STEP = 0.02
DIFFICULTY_BASE = 0.85
DIFFICULTY_STEP = 0.15
DEFAULT_HALF_LIFE_DAYS = 21.0

LEVEL_BANDS: tuple = (
    ("weak", 0.0, 0.40),
    ("developing", 0.40, 0.60),
    ("proficient", 0.60, 0.85),
    ("mastered", 0.85, 1.01),
)

LEVEL_LABELS_AR = {
    "weak": "ضعيف",
    "developing": "في تحسّن",
    "proficient": "متمكّن جزئياً",
    "mastered": "متقن",
}


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def learning_rate(attempts: int, difficulty: int = 2) -> float:
    """How far one answer moves the score.

    Early attempts move it a lot; after many attempts the score is stable.
    Harder questions move it a little more.
    """
    base = max(MIN_ALPHA, BASE_ALPHA - ALPHA_STEP * max(0, attempts))
    factor = DIFFICULTY_BASE + DIFFICULTY_STEP * clamp(difficulty, 1, 3)
    return min(0.60, base * factor)


def updated_score(current: float, correct: bool, difficulty: int = 2, attempts: int = 0) -> float:
    alpha = learning_rate(attempts, difficulty)
    target = 1.0 if correct else 0.0
    return clamp(current + alpha * (target - current))


def decay_factor(days: float, half_life_days: float = DEFAULT_HALF_LIFE_DAYS) -> float:
    if days <= 0:
        return 1.0
    return 0.5 ** (days / half_life_days)


def apply_decay(
    score: float,
    last_practiced: Optional[datetime],
    now: Optional[datetime] = None,
    half_life_days: float = DEFAULT_HALF_LIFE_DAYS,
) -> float:
    if last_practiced is None:
        return score
    now = now or datetime.now(last_practiced.tzinfo)
    if now.tzinfo is None and last_practiced.tzinfo is not None:
        now = now.replace(tzinfo=last_practiced.tzinfo)
    days = (now - last_practiced).total_seconds() / 86400.0
    return clamp(score * decay_factor(days, half_life_days))


def level_for(score: float) -> str:
    for name, low, high in LEVEL_BANDS:
        if low <= score < high:
            return name
    return "mastered"


def level_label_ar(level: str) -> str:
    return LEVEL_LABELS_AR.get(level, level)


@dataclass(frozen=True)
class MasteryDetail:
    concept_id: str
    score: float           # after decay
    stored_score: float    # as stored
    level: str
    attempts: int
    correct: int
    last_practiced_at: Optional[str]
    decayed: bool

    @property
    def level_ar(self) -> str:
        return level_label_ar(self.level)


class MasteryEngine:
    def __init__(self, db: Database, half_life_days: float = DEFAULT_HALF_LIFE_DAYS):
        self.db = db
        self.half_life_days = half_life_days

    # -- reads -------------------------------------------------------------
    def get(self, student_id: int, concept_id: str, now: Optional[datetime] = None) -> float:
        return self.detail(student_id, concept_id, now=now).score

    def detail(
        self, student_id: int, concept_id: str, now: Optional[datetime] = None
    ) -> MasteryDetail:
        row = self.db.get_mastery_row(student_id, concept_id)
        if row is None:
            return MasteryDetail(
                concept_id=concept_id,
                score=0.0,
                stored_score=0.0,
                level=level_for(0.0),
                attempts=0,
                correct=0,
                last_practiced_at=None,
                decayed=False,
            )
        last = parse_iso(row.last_practiced_at)
        score = apply_decay(row.score, last, now, self.half_life_days)
        return MasteryDetail(
            concept_id=concept_id,
            score=round(score, 6),
            stored_score=round(row.score, 6),
            level=level_for(score),
            attempts=row.attempts_count,
            correct=row.correct_count,
            last_practiced_at=row.last_practiced_at,
            decayed=abs(score - row.score) > 1e-9,
        )

    def get_all(self, student_id: int, now: Optional[datetime] = None) -> dict:
        concepts = self.db.list_concepts()
        rows = {row.concept_id: row for row in self.db.list_mastery(student_id)}
        out = {}
        for concept in concepts:
            row = rows.get(concept.id)
            if row is None:
                out[concept.id] = 0.0
                continue
            out[concept.id] = round(
                apply_decay(row.score, parse_iso(row.last_practiced_at), now, self.half_life_days), 6
            )
        return out

    def summary(self, student_id: int, now: Optional[datetime] = None) -> list:
        details = [self.detail(student_id, c.id, now=now) for c in self.db.list_concepts()]
        return sorted(details, key=lambda d: d.score)

    def weakest(self, student_id: int, limit: int = 3, now: Optional[datetime] = None) -> list:
        return self.summary(student_id, now=now)[:limit]

    # -- writes ------------------------------------------------------------
    def record(
        self,
        student_id: int,
        concept_id: str,
        correct: bool,
        difficulty: int = 2,
        now: Optional[datetime] = None,
    ) -> tuple:
        """Apply one answer to a concept and return (score_before, score_after)."""
        now = now or datetime.now().astimezone()
        detail = self.detail(student_id, concept_id, now=now)
        before = detail.score
        after = updated_score(before, correct, difficulty=difficulty, attempts=detail.attempts)
        self.db.upsert_mastery(
            student_id=student_id,
            concept_id=concept_id,
            score=after,
            attempts_count=detail.attempts + 1,
            correct_count=detail.correct + (1 if correct else 0),
            last_practiced_at=to_iso(now),
            now=now,
        )
        return before, after

    def seed_scores(self, student_id: int, scores: dict, now: Optional[datetime] = None) -> None:
        """Write mastery scores directly (used by tests and demos)."""
        for concept_id, score in scores.items():
            self.db.upsert_mastery(
                student_id=student_id,
                concept_id=concept_id,
                score=score,
                attempts_count=3,
                correct_count=round(score * 3),
                last_practiced_at=to_iso(now),
                now=now,
            )
