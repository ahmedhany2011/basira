"""Build the student's learning path.

A path is an ordered list of concepts to work on, each with a reason, a target
mastery and a set of questions. Ordering follows the concept graph, so a
prerequisite is never placed after the concept that needs it. Every rebuild
creates a new version and supersedes the old one.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from .adaptive_engine import AdaptiveEngine
from .db import Database, to_iso
from .knowledge_graph import KnowledgeGraph
from .mastery_engine import MasteryEngine
from .models import LearningPathRecord

GAP_THRESHOLD = 0.60
TARGET_MASTERY = 0.75
MAX_STEPS = 6
MIN_QUESTIONS = 3
MAX_QUESTIONS = 10

REASON_TEXT_AR = {
    "not_started": "لم تبدأ هذا المفهوم بعد، والبدء من هنا يفتح ما يعتمد عليه.",
    "critical_gap": "مستواك ضعيف جداً هنا، ويحتاج الأمر إعادة بناء من الأساسيات.",
    "skill_decay": "كان مستواك أفضل ثم تراجع بسبب عدم التدريب، فالمراجعة مطلوبة.",
    "needs_practice": "فهمك موجود لكنك تحتاج تدريباً إضافياً للوصول إلى الإتقان.",
}


@dataclass(frozen=True)
class PathStep:
    position: int
    concept_id: str
    concept_name_ar: str
    reason_code: str
    reason_text: str
    current_mastery: float
    target_mastery: float
    recommended_questions: int
    question_ids: tuple


@dataclass(frozen=True)
class LearningPath:
    id: Optional[int]
    student_id: int
    version: int
    status: str
    created_at: str
    notes: str
    steps: tuple

    @property
    def concept_ids(self) -> tuple:
        return tuple(step.concept_id for step in self.steps)

    def __len__(self) -> int:
        return len(self.steps)


class RecommendationEngine:
    def __init__(
        self,
        db: Database,
        graph: Optional[KnowledgeGraph] = None,
        mastery: Optional[MasteryEngine] = None,
        adaptive: Optional[AdaptiveEngine] = None,
        gap_threshold: float = GAP_THRESHOLD,
        target_mastery: float = TARGET_MASTERY,
        max_steps: int = MAX_STEPS,
    ):
        self.db = db
        self.graph = graph or KnowledgeGraph.from_db(db)
        self.mastery = mastery or MasteryEngine(db)
        self.adaptive = adaptive or AdaptiveEngine(db, self.graph, self.mastery)
        self.gap_threshold = gap_threshold
        self.target_mastery = target_mastery
        self.max_steps = max_steps

    # -- planning ----------------------------------------------------------
    def gap_concepts(self, student_id: int, now: Optional[datetime] = None) -> list:
        scores = self.mastery.get_all(student_id, now=now)
        return [cid for cid in self.graph.topological_order() if scores[cid] < self.gap_threshold]

    def plan_steps(
        self, student_id: int, now: Optional[datetime] = None, max_steps: Optional[int] = None
    ) -> list:
        """Concepts to work on, in teaching order, prerequisites first."""
        limit = max_steps if max_steps is not None else self.max_steps
        scores = self.mastery.get_all(student_id, now=now)
        gaps = set(self.gap_concepts(student_id, now=now))
        steps: list = []
        included: set = set()
        for concept_id in self.graph.topological_order():
            if concept_id not in gaps:
                continue
            blocking = [
                prereq
                for prereq in self.graph.prerequisites(concept_id)
                if prereq in gaps and prereq not in included
            ]
            if blocking:
                # cannot be worked on before its own gap prerequisites
                continue
            detail = self.mastery.detail(student_id, concept_id, now=now)
            steps.append(
                {
                    "concept_id": concept_id,
                    "score": round(scores[concept_id], 6),
                    "attempts": detail.attempts,
                    "stored_score": detail.stored_score,
                    "reason_code": self._reason_code(detail),
                }
            )
            included.add(concept_id)
            if len(steps) >= limit:
                break
        return steps

    @staticmethod
    def _reason_code(detail) -> str:
        if detail.attempts == 0:
            return "not_started"
        if detail.decayed and detail.score < detail.stored_score - 0.02:
            return "skill_decay"
        if detail.score < 0.35:
            return "critical_gap"
        return "needs_practice"

    def _question_ids_for(self, student_id: int, concept_id: str, count: int, used: set) -> list:
        picked: list = []
        for _ in range(count):
            selection = self.adaptive.select(
                student_id, target_concept=concept_id, exclude_question_ids=used | set(picked)
            )
            if selection is None or selection.concept_id != concept_id:
                break
            picked.append(selection.question.id)
        return picked

    # -- persistence -------------------------------------------------------
    def build(
        self,
        student_id: int,
        now: Optional[datetime] = None,
        persist: bool = True,
        notes: str = "",
        max_steps: Optional[int] = None,
    ) -> LearningPath:
        planned = self.plan_steps(student_id, now=now, max_steps=max_steps)
        used: set = set()
        steps = []
        for position, item in enumerate(planned, start=1):
            concept_id = item["concept_id"]
            gap = max(0.0, self.target_mastery - item["score"])
            wanted = int(min(MAX_QUESTIONS, max(MIN_QUESTIONS, math.ceil(gap * 10))))
            question_ids = self._question_ids_for(student_id, concept_id, wanted, used)
            used.update(question_ids)
            steps.append(
                PathStep(
                    position=position,
                    concept_id=concept_id,
                    concept_name_ar=self.graph.name(concept_id),
                    reason_code=item["reason_code"],
                    reason_text=REASON_TEXT_AR[item["reason_code"]],
                    current_mastery=item["score"],
                    target_mastery=self.target_mastery,
                    recommended_questions=max(len(question_ids), MIN_QUESTIONS),
                    question_ids=tuple(question_ids),
                )
            )

        status = "active" if steps else "completed"
        if not notes:
            notes = (
                f"{len(steps)} concepts to work on"
                if steps
                else "all concepts are at or above the target level"
            )

        path_id: Optional[int] = None
        version = self.db.next_path_version(student_id)
        created_at = to_iso(now)
        if persist:
            record = self.db.create_learning_path(
                student_id=student_id, status=status, notes=notes, now=now, version=version
            )
            path_id = record.id
            version = record.version
            created_at = record.created_at
            for step in steps:
                self.db.create_recommendation(
                    path_id=record.id,
                    position=step.position,
                    concept_id=step.concept_id,
                    reason_code=step.reason_code,
                    reason_text=step.reason_text,
                    target_mastery=step.target_mastery,
                    recommended_questions=step.recommended_questions,
                    question_ids=step.question_ids,
                    now=now,
                )

        return LearningPath(
            id=path_id,
            student_id=student_id,
            version=version,
            status=status,
            created_at=created_at,
            notes=notes,
            steps=tuple(steps),
        )

    def regenerate(
        self,
        student_id: int,
        now: Optional[datetime] = None,
        notes: str = "",
        max_steps: Optional[int] = None,
    ) -> LearningPath:
        """Supersede the current path and build a fresh one."""
        self.db.supersede_paths(student_id, now=now)
        return self.build(student_id, now=now, persist=True, notes=notes, max_steps=max_steps)

    # -- reads -------------------------------------------------------------
    def load(self, path_id: int) -> LearningPath:
        record = self.db.get_learning_path(path_id)
        return self._from_record(record)

    def active_path(self, student_id: int) -> Optional[LearningPath]:
        record = self.db.get_active_path(student_id)
        if record is None:
            return None
        return self._from_record(record)

    def _from_record(self, record: LearningPathRecord) -> LearningPath:
        rows = self.db.list_recommendations(record.id)
        steps = tuple(
            PathStep(
                position=row.position,
                concept_id=row.concept_id,
                concept_name_ar=self.graph.name(row.concept_id),
                reason_code=row.reason_code,
                reason_text=row.reason_text,
                current_mastery=self.mastery.get(record.student_id, row.concept_id),
                target_mastery=row.target_mastery,
                recommended_questions=row.recommended_questions,
                question_ids=tuple(row.question_ids),
            )
            for row in rows
        )
        return LearningPath(
            id=record.id,
            student_id=record.student_id,
            version=record.version,
            status=record.status,
            created_at=record.created_at,
            notes=record.notes,
            steps=steps,
        )

    # -- presentation ------------------------------------------------------
    def render(self, path: LearningPath) -> str:
        if not path.steps:
            return "كل المفاهيم في المستوى المطلوب، لا توجد فجوات حالياً."
        lines = [f"خطة التعلّم (الإصدار {path.version})"]
        for step in path.steps:
            lines.append(
                f"{step.position}. {step.concept_name_ar} "
                f"({step.current_mastery:.0%} ← {step.target_mastery:.0%}) - "
                f"{step.reason_text} [{step.recommended_questions} أسئلة]"
            )
        return "\n".join(lines)
