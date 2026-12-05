"""Typed records used across the BASIRA engine.

The database layer converts sqlite3 rows into these dataclasses so the rest of
the engine never touches raw rows.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

ERROR_CODES: tuple[str, ...] = (
    "concept_misunderstanding",
    "rule_application",
    "arithmetic_slip",
    "order_of_operations",
    "sign_error",
    "prerequisite_gap",
    "undetermined",
)

ERROR_CODE_LABELS_AR: dict[str, str] = {
    "concept_misunderstanding": "فهم خاطئ للمفهوم",
    "rule_application": "تطبيق خاطئ للقاعدة",
    "arithmetic_slip": "خطأ حسابي بسيط",
    "order_of_operations": "خطأ في ترتيب العمليات",
    "sign_error": "خطأ في الإشارة",
    "prerequisite_gap": "فجوة في متطلب سابق",
    "undetermined": "خطأ غير محدد",
}

MASTERY_LEVELS: tuple[str, ...] = ("weak", "developing", "proficient", "mastered")


def _loads(raw: Any, default: Any) -> Any:
    if raw is None or raw == "":
        return default
    if isinstance(raw, (list, dict)):
        return raw
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


@dataclass(frozen=True)
class Concept:
    id: str
    slug: str
    name_ar: str
    name_en: str
    description_ar: str = ""
    difficulty: int = 2
    sort_order: int = 100

    @classmethod
    def from_row(cls, row: Any) -> "Concept":
        return cls(
            id=row["id"],
            slug=row["slug"],
            name_ar=row["name_ar"],
            name_en=row["name_en"],
            description_ar=row["description_ar"],
            difficulty=row["difficulty"],
            sort_order=row["sort_order"],
        )


@dataclass(frozen=True)
class ConceptRelation:
    concept_id: str
    prerequisite_id: str
    strength: float = 1.0

    @classmethod
    def from_row(cls, row: Any) -> "ConceptRelation":
        return cls(
            concept_id=row["concept_id"],
            prerequisite_id=row["prerequisite_id"],
            strength=float(row["strength"]),
        )


@dataclass(frozen=True)
class Trap:
    """A wrong value a student is likely to produce, with the error it implies."""

    value: str
    code: str
    note: str = ""
    confidence: Optional[float] = None
    answer_type: Optional[str] = None

    @classmethod
    def from_dict(cls, data: dict) -> "Trap":
        return cls(
            value=str(data["value"]),
            code=str(data["code"]),
            note=str(data.get("note", "")),
            confidence=data.get("confidence"),
            answer_type=data.get("answer_type"),
        )

    def to_dict(self) -> dict:
        out: dict[str, Any] = {"value": self.value, "code": self.code}
        if self.note:
            out["note"] = self.note
        if self.confidence is not None:
            out["confidence"] = self.confidence
        if self.answer_type is not None:
            out["answer_type"] = self.answer_type
        return out


@dataclass(frozen=True)
class SolutionStep:
    index: int
    text_ar: str
    expression: str = ""
    value: Optional[str] = None
    answer_type: str = "number"
    traps: tuple[Trap, ...] = ()

    @classmethod
    def from_dict(cls, data: dict, fallback_index: int = 1) -> "SolutionStep":
        return cls(
            index=int(data.get("index", fallback_index)),
            text_ar=str(data.get("text_ar", data.get("text", ""))),
            expression=str(data.get("expression", "")),
            value=None if data.get("value") is None else str(data["value"]),
            answer_type=str(data.get("answer_type", "number")),
            traps=tuple(Trap.from_dict(t) for t in data.get("traps", [])),
        )

    def to_dict(self) -> dict:
        out: dict[str, Any] = {"index": self.index, "text_ar": self.text_ar}
        if self.expression:
            out["expression"] = self.expression
        if self.value is not None:
            out["value"] = self.value
            out["answer_type"] = self.answer_type
        if self.traps:
            out["traps"] = [t.to_dict() for t in self.traps]
        return out


@dataclass(frozen=True)
class Question:
    id: str
    concept_id: str
    prompt_ar: str
    answer_type: str
    correct_answer: str
    difficulty: int = 2
    hint_ar: str = ""
    solution_steps: tuple[SolutionStep, ...] = ()
    expression: Optional[str] = None
    options: tuple[dict, ...] = ()
    traps: tuple[Trap, ...] = ()
    source: str = "seed"
    created_at: str = ""

    @classmethod
    def from_row(cls, row: Any) -> "Question":
        steps = _loads(row["solution_steps"], [])
        return cls(
            id=row["id"],
            concept_id=row["concept_id"],
            prompt_ar=row["prompt_ar"],
            answer_type=row["answer_type"],
            correct_answer=row["correct_answer"],
            difficulty=row["difficulty"],
            hint_ar=row["hint_ar"],
            solution_steps=tuple(
                SolutionStep.from_dict(s, i + 1) for i, s in enumerate(steps)
            ),
            expression=row["expression"],
            options=tuple(_loads(row["options"], [])),
            traps=tuple(Trap.from_dict(t) for t in _loads(row["traps"], [])),
            source=row["source"],
            created_at=row["created_at"],
        )

    @property
    def step_count(self) -> int:
        return len(self.solution_steps)


@dataclass(frozen=True)
class Student:
    id: int
    external_id: str
    name: str
    grade: str
    created_at: str
    updated_at: str

    @classmethod
    def from_row(cls, row: Any) -> "Student":
        return cls(
            id=row["id"],
            external_id=row["external_id"],
            name=row["name"],
            grade=row["grade"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )


@dataclass(frozen=True)
class Attempt:
    id: int
    student_id: int
    question_id: str
    submitted_answer: str
    submitted_steps: tuple[dict, ...]
    is_correct: bool
    time_spent_seconds: Optional[int]
    created_at: str

    @classmethod
    def from_row(cls, row: Any) -> "Attempt":
        return cls(
            id=row["id"],
            student_id=row["student_id"],
            question_id=row["question_id"],
            submitted_answer=row["submitted_answer"],
            submitted_steps=tuple(_loads(row["submitted_steps"], [])),
            is_correct=bool(row["is_correct"]),
            time_spent_seconds=row["time_spent_seconds"],
            created_at=row["created_at"],
        )


@dataclass(frozen=True)
class ErrorRecord:
    id: int
    attempt_id: int
    student_id: int
    concept_id: str
    error_code: str
    confidence: float
    step_index: Optional[int]
    source: str
    evidence: str
    note: str
    created_at: str

    @classmethod
    def from_row(cls, row: Any) -> "ErrorRecord":
        return cls(
            id=row["id"],
            attempt_id=row["attempt_id"],
            student_id=row["student_id"],
            concept_id=row["concept_id"],
            error_code=row["error_code"],
            confidence=float(row["confidence"]),
            step_index=row["step_index"],
            source=row["source"],
            evidence=row["evidence"],
            note=row["note"],
            created_at=row["created_at"],
        )


@dataclass(frozen=True)
class MasteryRecord:
    student_id: int
    concept_id: str
    score: float
    attempts_count: int
    correct_count: int
    last_practiced_at: Optional[str]
    updated_at: str

    @classmethod
    def from_row(cls, row: Any) -> "MasteryRecord":
        return cls(
            student_id=row["student_id"],
            concept_id=row["concept_id"],
            score=float(row["score"]),
            attempts_count=row["attempts_count"],
            correct_count=row["correct_count"],
            last_practiced_at=row["last_practiced_at"],
            updated_at=row["updated_at"],
        )


@dataclass(frozen=True)
class LearningPathRecord:
    id: int
    student_id: int
    version: int
    status: str
    created_at: str
    updated_at: str
    notes: str

    @classmethod
    def from_row(cls, row: Any) -> "LearningPathRecord":
        return cls(
            id=row["id"],
            student_id=row["student_id"],
            version=row["version"],
            status=row["status"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            notes=row["notes"],
        )


@dataclass(frozen=True)
class RecommendationRecord:
    id: int
    path_id: int
    position: int
    concept_id: str
    reason_code: str
    reason_text: str
    target_mastery: float
    recommended_questions: int
    question_ids: tuple[str, ...]
    status: str
    created_at: str

    @classmethod
    def from_row(cls, row: Any) -> "RecommendationRecord":
        return cls(
            id=row["id"],
            path_id=row["path_id"],
            position=row["position"],
            concept_id=row["concept_id"],
            reason_code=row["reason_code"],
            reason_text=row["reason_text"],
            target_mastery=float(row["target_mastery"]),
            recommended_questions=row["recommended_questions"],
            question_ids=tuple(_loads(row["question_ids"], [])),
            status=row["status"],
            created_at=row["created_at"],
        )


# ---------------------------------------------------------------------------
# Answer submission and analysis records (no database involvement)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class StepSubmission:
    index: int
    value: str

    @classmethod
    def coerce(cls, raw: Any, fallback_index: int = 1) -> "StepSubmission":
        if isinstance(raw, StepSubmission):
            return raw
        if isinstance(raw, dict):
            return cls(
                index=int(raw.get("index", fallback_index)),
                value=str(raw.get("value", "")),
            )
        if isinstance(raw, (list, tuple)) and len(raw) == 2:
            return cls(index=int(raw[0]), value=str(raw[1]))
        return cls(index=fallback_index, value=str(raw))


@dataclass(frozen=True)
class Submission:
    answer: str = ""
    steps: tuple[StepSubmission, ...] = ()
    time_spent_seconds: Optional[int] = None

    @classmethod
    def build(
        cls,
        answer: str = "",
        steps: Iterable[Any] = (),
        time_spent_seconds: Optional[int] = None,
    ) -> "Submission":
        coerced = tuple(
            StepSubmission.coerce(s, i + 1) for i, s in enumerate(steps)
        )
        return cls(answer=answer, steps=coerced, time_spent_seconds=time_spent_seconds)


@dataclass(frozen=True)
class StepCheck:
    index: int
    expected: Optional[str]
    submitted: Optional[str]
    ok: Optional[bool]

    @property
    def checked(self) -> bool:
        return self.ok is not None


@dataclass(frozen=True)
class Analysis:
    question_id: str
    answer_type: str
    submitted_answer: str
    expected_answer: str
    normalized_answer: str
    is_correct: bool
    parse_error: Optional[str] = None
    blank: bool = False
    step_checks: tuple[StepCheck, ...] = ()
    first_error_step: Optional[int] = None
    signals: dict = field(default_factory=dict)

    @property
    def traps_hit(self) -> tuple[dict, ...]:
        return tuple(self.signals.get("traps_hit", ()))


@dataclass(frozen=True)
class Diagnosis:
    code: str
    confidence: float
    note: str = ""
    evidence: str = ""
    step_index: Optional[int] = None
    source: str = ""

    @property
    def label_ar(self) -> str:
        return ERROR_CODE_LABELS_AR.get(self.code, self.code)

    def to_dict(self) -> dict:
        return {
            "code": self.code,
            "confidence": round(self.confidence, 4),
            "note": self.note,
            "evidence": self.evidence,
            "step_index": self.step_index,
            "source": self.source,
        }


@dataclass(frozen=True)
class Classification:
    diagnoses: tuple[Diagnosis, ...] = ()
    primary: Optional[Diagnosis] = None

    @property
    def codes(self) -> tuple[str, ...]:
        return tuple(d.code for d in self.diagnoses)

    def get(self, code: str) -> Optional[Diagnosis]:
        for d in self.diagnoses:
            if d.code == code:
                return d
        return None
