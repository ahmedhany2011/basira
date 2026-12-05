"""One assessment attempt, wired end to end.

``AssessmentService.submit`` is the entry point a server would call:

1. analyse the submission,
2. classify the mistake (with the student's mastery as context),
3. store the attempt and any error records,
4. update mastery,
5. pick the next question and write Arabic feedback.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Iterable, Optional

from .adaptive_engine import AdaptiveEngine, Selection
from .answer_analyzer import AnswerAnalyzer
from .db import Database
from .error_classifier import ClassificationContext, ErrorClassifier
from .knowledge_graph import KnowledgeGraph
from .mastery_engine import MasteryEngine, level_label_ar
from .models import Analysis, Classification, Question, Submission


@dataclass(frozen=True)
class AttemptResult:
    attempt_id: int
    question_id: str
    concept_id: str
    concept_name_ar: str
    is_correct: bool
    analysis: Analysis
    classification: Classification
    mastery_before: float
    mastery_after: float
    error_records: tuple
    next_question: Optional[Selection]
    feedback_ar: str

    @property
    def error_codes(self) -> tuple:
        return self.classification.codes

    @property
    def primary_error(self) -> Optional[str]:
        return self.classification.primary.code if self.classification.primary else None


class AssessmentService:
    def __init__(
        self,
        db: Database,
        graph: Optional[KnowledgeGraph] = None,
        analyzer: Optional[AnswerAnalyzer] = None,
        classifier: Optional[ErrorClassifier] = None,
        mastery: Optional[MasteryEngine] = None,
        adaptive: Optional[AdaptiveEngine] = None,
    ):
        self.db = db
        self.graph = graph or KnowledgeGraph.from_db(db)
        self.analyzer = analyzer or AnswerAnalyzer()
        self.classifier = classifier or ErrorClassifier()
        self.mastery = mastery or MasteryEngine(db)
        self.adaptive = adaptive or AdaptiveEngine(db, self.graph, self.mastery)

    # -- main entry point --------------------------------------------------
    def submit(
        self,
        student_id: int,
        question_id: str,
        answer: str = "",
        steps: Iterable = (),
        time_spent_seconds: Optional[int] = None,
        now: Optional[datetime] = None,
        include_next: bool = True,
    ) -> AttemptResult:
        question = self.db.get_question(question_id)
        submission = Submission.build(answer=answer, steps=steps, time_spent_seconds=time_spent_seconds)
        analysis = self.analyzer.analyze(question, submission)
        classification = self.classifier.classify(
            analysis, question, self._context(student_id, question, now)
        )

        attempt = self.db.create_attempt(
            student_id=student_id,
            question_id=question.id,
            submitted_answer=submission.answer,
            submitted_steps=[
                {"index": step.index, "value": step.value} for step in submission.steps
            ],
            is_correct=analysis.is_correct,
            time_spent_seconds=time_spent_seconds,
            now=now,
        )

        records = []
        if not analysis.is_correct:
            for diagnosis in classification.diagnoses:
                records.append(
                    self.db.create_error_record(
                        attempt_id=attempt.id,
                        student_id=student_id,
                        concept_id=question.concept_id,
                        error_code=diagnosis.code,
                        confidence=diagnosis.confidence,
                        step_index=diagnosis.step_index,
                        source=diagnosis.source,
                        evidence=diagnosis.evidence,
                        note=diagnosis.note,
                        now=now,
                    )
                )

        before, after = self.mastery.record(
            student_id,
            question.concept_id,
            correct=analysis.is_correct,
            difficulty=question.difficulty,
            now=now,
        )

        next_selection = None
        if include_next:
            next_selection = self.adaptive.select(
                student_id,
                exclude_question_ids=[question.id],
                now=now,
            )

        return AttemptResult(
            attempt_id=attempt.id,
            question_id=question.id,
            concept_id=question.concept_id,
            concept_name_ar=self.graph.name(question.concept_id),
            is_correct=analysis.is_correct,
            analysis=analysis,
            classification=classification,
            mastery_before=round(before, 6),
            mastery_after=round(after, 6),
            error_records=tuple(records),
            next_question=next_selection,
            feedback_ar=self.feedback(question, analysis, classification, after),
        )

    # -- context -----------------------------------------------------------
    def _context(
        self, student_id: int, question: Question, now: Optional[datetime]
    ) -> ClassificationContext:
        return ClassificationContext(
            mastery=self.mastery.get_all(student_id, now=now),
            prerequisites=tuple(self.graph.prerequisites(question.concept_id)),
            concept_error_streak=self.db.concept_error_streak(student_id, question.concept_id),
            recent_error_codes=tuple(
                self.db.recent_error_codes(student_id, question.concept_id, limit=5)
            ),
        )

    # -- feedback ----------------------------------------------------------
    def feedback(
        self,
        question: Question,
        analysis: Analysis,
        classification: Classification,
        mastery_after: float,
    ) -> str:
        if analysis.is_correct:
            note = ""
            if analysis.signals.get("unreduced_fraction"):
                note = " الكسر صحيح لكن يُفضّل كتابته في أبسط صورة."
            return (
                f"إجابة صحيحة.{note} مستوى إتقانك الآن {mastery_after:.0%} "
                f"({level_label_ar(self._level(mastery_after))})."
            )

        primary = classification.primary
        code_label = primary.label_ar if primary else "غير محدد"
        confidence = f"{primary.confidence:.0%}" if primary else "—"
        parts = [f"الإجابة غير صحيحة. نوع الخطأ: {code_label} (ثقة {confidence})."]
        if primary and primary.note:
            parts.append(primary.note + ".")
        parts.append("الخطوات الصحيحة:")
        for step in question.solution_steps:
            parts.append(f"{step.index}) {step.text_ar}")
        return "\n".join(parts)

    @staticmethod
    def _level(score: float) -> str:
        from .mastery_engine import level_for

        return level_for(score)

    # -- reads -------------------------------------------------------------
    def history(self, student_id: int, limit: int = 20) -> list:
        rows = self.db.list_attempts(student_id, limit=limit)
        out = []
        for attempt in rows:
            question = self.db.get_question(attempt.question_id)
            out.append(
                {
                    "attempt_id": attempt.id,
                    "question_id": attempt.question_id,
                    "concept_id": question.concept_id,
                    "is_correct": attempt.is_correct,
                    "submitted_answer": attempt.submitted_answer,
                    "created_at": attempt.created_at,
                }
            )
        return out

    def error_profile(self, student_id: int) -> dict:
        return self.db.error_code_counts(student_id)
