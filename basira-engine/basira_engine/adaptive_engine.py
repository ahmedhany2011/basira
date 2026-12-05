"""Pick the next question.

The rule the engine follows is: work on the weakest concept the student is
*ready* for (all its prerequisites are solid), at a difficulty that matches the
current score, and do not repeat a question the student just saw.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Iterable, Optional

from .db import Database
from .knowledge_graph import KnowledgeGraph
from .mastery_engine import MasteryEngine
from .models import Question


@dataclass(frozen=True)
class Selection:
    question: Question
    concept_id: str
    concept_name_ar: str
    reason: str
    desired_difficulty: int
    mastery: float
    candidates_considered: int


class AdaptiveEngine:
    def __init__(
        self,
        db: Database,
        graph: Optional[KnowledgeGraph] = None,
        mastery: Optional[MasteryEngine] = None,
        ready_threshold: float = 0.5,
        recent_window: int = 5,
        mastered_threshold: float = 0.85,
    ):
        self.db = db
        self.graph = graph or KnowledgeGraph.from_db(db)
        self.mastery = mastery or MasteryEngine(db)
        self.ready_threshold = ready_threshold
        self.recent_window = recent_window
        self.mastered_threshold = mastered_threshold

    # -- policy ------------------------------------------------------------
    @staticmethod
    def desired_difficulty(mastery: float) -> int:
        if mastery < 0.40:
            return 1
        if mastery < 0.70:
            return 2
        return 3

    def focus_concept(
        self,
        student_id: int,
        mastery_map: Optional[dict] = None,
        target_concept: Optional[str] = None,
        now: Optional[datetime] = None,
    ) -> str:
        if target_concept:
            return target_concept
        scores = mastery_map if mastery_map is not None else self.mastery.get_all(student_id, now=now)
        ready = [
            cid
            for cid in self.graph.ready_concepts(scores, self.ready_threshold)
            if scores.get(cid, 0.0) < self.mastered_threshold
        ]
        if not ready:
            ready = list(self.graph.topological_order())
        return min(ready, key=lambda cid: (scores.get(cid, 0.0), self.graph.order_index(cid)))

    def select(
        self,
        student_id: int,
        target_concept: Optional[str] = None,
        exclude_question_ids: Iterable[str] = (),
        now: Optional[datetime] = None,
    ) -> Optional[Selection]:
        scores = self.mastery.get_all(student_id, now=now)
        concept_id = self.focus_concept(student_id, scores, target_concept, now=now)
        excluded = set(exclude_question_ids)
        excluded.update(self.db.recent_question_ids(student_id, self.recent_window))
        answered = set(self.db.correct_question_ids(student_id))
        counts = self.db.question_attempt_counts(student_id)

        selection = self._pick(concept_id, scores, excluded, answered, counts, "weakest_ready_concept")
        if selection is not None:
            return selection

        # the focus concept is exhausted: fall back to the next weakest concept
        for candidate in sorted(
            self.graph.topological_order(),
            key=lambda cid: (scores.get(cid, 0.0), self.graph.order_index(cid)),
        ):
            if candidate == concept_id:
                continue
            selection = self._pick(
                candidate, scores, excluded, answered, counts, "fallback_next_concept"
            )
            if selection is not None:
                return selection

        # everything is answered: allow repeats of questions already answered
        for candidate in sorted(
            self.graph.topological_order(),
            key=lambda cid: (scores.get(cid, 0.0), self.graph.order_index(cid)),
        ):
            selection = self._pick(candidate, scores, excluded, set(), counts, "spaced_review")
            if selection is not None:
                return selection
        return None

    # -- internals ---------------------------------------------------------
    def _pick(
        self,
        concept_id: str,
        scores: dict,
        excluded: set,
        answered_correctly: set,
        attempt_counts: dict,
        reason: str,
    ) -> Optional[Selection]:
        mastery = scores.get(concept_id, 0.0)
        wanted = self.desired_difficulty(mastery)
        pool = [
            question
            for question in self.db.list_questions(concept_id=concept_id)
            if question.id not in excluded and question.id not in answered_correctly
        ]
        if not pool:
            return None
        pool.sort(
            key=lambda q: (
                abs(q.difficulty - wanted),
                attempt_counts.get(q.id, 0),
                q.difficulty,
                q.id,
            )
        )
        question = pool[0]
        return Selection(
            question=question,
            concept_id=concept_id,
            concept_name_ar=self.graph.name(concept_id),
            reason=reason,
            desired_difficulty=wanted,
            mastery=round(mastery, 6),
            candidates_considered=len(pool),
        )
