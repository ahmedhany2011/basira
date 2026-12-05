"""Classify *why* an answer is wrong, with a confidence for each reason.

Seven codes are used, in the order of specificity:

``order_of_operations``  the work followed the written order instead of precedence
``sign_error``           the magnitude is right and the sign is not
``rule_application``     a rule was applied to the wrong shape of problem
``concept_misunderstanding``  the idea itself is wrong (a known wrong method)
``arithmetic_slip``      the method is right and one calculation is off
``prerequisite_gap``     the failure sits in an earlier concept the student lacks
``undetermined``         not enough evidence
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from .models import Analysis, Classification, Diagnosis, Question

#: fallback confidence per code when the data does not set one
DEFAULT_CONFIDENCE: dict = {
    "order_of_operations": 0.90,
    "sign_error": 0.85,
    "rule_application": 0.78,
    "concept_misunderstanding": 0.80,
    "arithmetic_slip": 0.70,
    "prerequisite_gap": 0.55,
    "undetermined": 0.35,
}

#: tie-break order when two diagnoses share a confidence
CODE_PRIORITY: tuple = (
    "order_of_operations",
    "sign_error",
    "rule_application",
    "concept_misunderstanding",
    "arithmetic_slip",
    "prerequisite_gap",
    "undetermined",
)

MIN_PRIMARY_CONFIDENCE = 0.50
MAX_RECORDS = 3
PREREQUISITE_WEAK = 0.40
PREREQUISITE_TOPIC_FLOOR = 0.35
STREAK_THRESHOLD = 3


@dataclass(frozen=True)
class ClassificationContext:
    """Evidence the classifier needs from outside the single attempt."""

    mastery: dict = field(default_factory=dict)          # concept id -> effective mastery
    prerequisites: tuple = ()                            # concept ids required by this question
    concept_error_streak: int = 0
    recent_error_codes: tuple = ()


class ErrorClassifier:
    def __init__(
        self,
        default_confidence: Optional[dict] = None,
        min_primary_confidence: float = MIN_PRIMARY_CONFIDENCE,
    ):
        self.default_confidence = {**DEFAULT_CONFIDENCE, **(default_confidence or {})}
        self.min_primary_confidence = min_primary_confidence

    def classify(
        self,
        analysis: Analysis,
        question: Question,
        context: Optional[ClassificationContext] = None,
    ) -> Classification:
        if analysis.is_correct:
            return Classification()

        context = context or ClassificationContext()

        # A blank or unreadable answer carries no evidence about the mistake.
        early = self._from_blank_or_unparsed(analysis)
        if early:
            return Classification(diagnoses=tuple(early), primary=early[0])

        candidates: list[Diagnosis] = []
        candidates.extend(self._from_traps(analysis))
        candidates.extend(self._from_signals(analysis))
        candidates.extend(self._from_streak(context))
        candidates.extend(self._from_prerequisites(context, question))

        if not candidates:
            candidates.append(
                Diagnosis(
                    code="undetermined",
                    confidence=self.default_confidence["undetermined"],
                    note="لا يوجد نمط خطأ معروف يطابق الإجابة",
                    evidence=f"submitted={analysis.submitted_answer!r}",
                    source="fallback",
                )
            )

        merged = self._merge(candidates)
        if merged and merged[0].confidence < self.min_primary_confidence:
            merged.insert(
                0,
                Diagnosis(
                    code="undetermined",
                    confidence=max(0.4, merged[0].confidence),
                    note="الأدلة غير كافية لتحديد نوع الخطأ",
                    evidence=merged[0].evidence,
                    source="fallback",
                ),
            )
            merged = self._merge(merged)

        merged = merged[:MAX_RECORDS]
        return Classification(diagnoses=tuple(merged), primary=merged[0] if merged else None)

    # -- sources -----------------------------------------------------------
    def _from_traps(self, analysis: Analysis) -> list:
        out = []
        for hit in analysis.traps_hit:
            code = hit["code"]
            base = hit["confidence"]
            if base is None:
                base = self.default_confidence.get(code, 0.6)
            if hit["source"] == "step_trap":
                base = min(0.95, base + 0.05)
            evidence = f"answer={analysis.submitted_answer!r} matched known wrong value {hit['value']!r}"
            if hit["step_index"] is not None:
                evidence = (
                    f"step {hit['step_index']} = {hit['value']!r} matched a known wrong step"
                )
            out.append(
                Diagnosis(
                    code=code,
                    confidence=self._clamp(base),
                    note=hit["note"],
                    evidence=evidence,
                    step_index=hit["step_index"],
                    source=hit["source"],
                )
            )
        return out

    def _from_signals(self, analysis: Analysis) -> list:
        out = []
        if analysis.signals.get("left_to_right"):
            out.append(
                Diagnosis(
                    code="order_of_operations",
                    confidence=self.default_confidence["order_of_operations"],
                    note="نُفِّذت العمليات بالترتيب المكتوب دون مراعاة الأولوية",
                    evidence=f"answer={analysis.submitted_answer!r} equals the left-to-right value",
                    source="left_to_right",
                )
            )
        if analysis.signals.get("sign_flip"):
            out.append(
                Diagnosis(
                    code="sign_error",
                    confidence=self.default_confidence["sign_error"],
                    note="القيمة صحيحة والإشارة معكوسة",
                    evidence=f"answer={analysis.submitted_answer!r} is the negative of {analysis.expected_answer!r}",
                    source="sign_flip",
                )
            )
        if analysis.signals.get("near_miss"):
            out.append(
                Diagnosis(
                    code="arithmetic_slip",
                    confidence=self.default_confidence["arithmetic_slip"],
                    note="الطريقة سليمة ويبدو أن هناك خطأ حسابياً صغيراً",
                    evidence=f"answer={analysis.submitted_answer!r} is close to {analysis.expected_answer!r}",
                    source="near_miss",
                )
            )
        return out

    def _from_streak(self, context: ClassificationContext) -> list:
        if context.concept_error_streak >= STREAK_THRESHOLD:
            return [
                Diagnosis(
                    code="concept_misunderstanding",
                    confidence=0.65,
                    note="تكرار الخطأ في المفهوم نفسه يشير إلى فهم خاطئ وليس سهواً",
                    evidence=f"{context.concept_error_streak} consecutive wrong attempts on this concept",
                    source="streak",
                )
            ]
        return []

    def _from_prerequisites(self, context: ClassificationContext, question: Question) -> list:
        if not context.prerequisites:
            return []
        # Only meaningful when the topic itself has some footing: a student who
        # has never practised this concept is simply at the start of it.
        if float(context.mastery.get(question.concept_id, 0.0)) < PREREQUISITE_TOPIC_FLOOR:
            return []
        weak = [
            (concept, float(context.mastery.get(concept, 0.0)))
            for concept in context.prerequisites
            if float(context.mastery.get(concept, 0.0)) < PREREQUISITE_WEAK
        ]
        if not weak:
            return []
        weakest_concept, weakest_score = min(weak, key=lambda item: item[1])
        confidence = 0.50 + 0.12 * (PREREQUISITE_WEAK - weakest_score) / PREREQUISITE_WEAK
        return [
            Diagnosis(
                code="prerequisite_gap",
                confidence=self._clamp(confidence),
                note=f"المفهوم السابق {weakest_concept} ما زال ضعيفاً",
                evidence=f"{weakest_concept} mastery={weakest_score:.2f}",
                source="prerequisite",
            )
        ]

    def _from_blank_or_unparsed(self, analysis: Analysis) -> list:
        if analysis.blank:
            return [
                Diagnosis(
                    code="undetermined",
                    confidence=0.45,
                    note="لم تُسلَّم إجابة",
                    evidence="empty submission",
                    source="blank",
                )
            ]
        if analysis.parse_error:
            return [
                Diagnosis(
                    code="undetermined",
                    confidence=0.45,
                    note="تعذّر قراءة الإجابة المكتوبة",
                    evidence=analysis.parse_error,
                    source="unparsed",
                )
            ]
        return []

    # -- helpers -----------------------------------------------------------
    @staticmethod
    def _clamp(value: float) -> float:
        return max(0.0, min(1.0, round(float(value), 4)))

    @staticmethod
    def _merge(diagnoses: list) -> list:
        best: dict = {}
        for diagnosis in diagnoses:
            current = best.get(diagnosis.code)
            if current is None or diagnosis.confidence > current.confidence:
                best[diagnosis.code] = diagnosis
        ordered = sorted(
            best.values(),
            key=lambda d: (-d.confidence, CODE_PRIORITY.index(d.code)),
        )
        return ordered
