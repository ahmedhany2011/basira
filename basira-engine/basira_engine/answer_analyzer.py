"""Turn a raw student submission into comparable evidence.

The analyser answers three questions for one attempt:

* is the final answer correct (mathematically, not by string match)?
* where did the work first go wrong, step by step?
* which known wrong answers does the submission match?
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from typing import Optional

from .answers import (
    AnswerParseError,
    equivalent,
    evaluate_infix,
    parse_answer,
    parse_number,
)
from .models import Analysis, Question, StepCheck, Submission


@dataclass(frozen=True)
class AnalyzerConfig:
    #: how far an integer answer may be from the right one and still count as a slip
    near_miss_window: int = 3


class AnswerAnalyzer:
    def __init__(self, config: Optional[AnalyzerConfig] = None):
        self.config = config or AnalyzerConfig()

    # -- public API --------------------------------------------------------
    def analyze(self, question: Question, submission: Submission) -> Analysis:
        raw_answer = (submission.answer or "").strip()
        expected_raw = question.correct_answer
        blank = not raw_answer and not any(s.value.strip() for s in submission.steps)

        expected_value, expected_error = self._parse(expected_raw, question)
        submitted_value, submitted_error = self._parse(raw_answer, question)

        parse_error = None
        if submitted_error and not blank:
            parse_error = submitted_error

        is_correct = False
        if submitted_value is not None and expected_value is not None:
            is_correct = equivalent(submitted_value, expected_value)

        step_checks = self._check_steps(question, submission)
        first_error_step = next(
            (check.index for check in step_checks if check.ok is False), None
        )

        signals: dict = {
            "blank": blank,
            "traps_hit": self._trap_hits(question, submission, submitted_value, step_checks),
            "sign_flip": False,
            "near_miss": False,
            "left_to_right": False,
            "unreduced_fraction": False,
            "unparsed_answer": parse_error is not None,
        }
        if submitted_value is not None and expected_value is not None and not is_correct:
            signals["sign_flip"] = self._is_sign_flip(submitted_value, expected_value)
            signals["near_miss"] = self._is_near_miss(submitted_value, expected_value)
        if not is_correct and submitted_value is not None:
            signals["left_to_right"] = self._matches_left_to_right(question, submitted_value)
        if is_correct and question.answer_type in ("fraction", "number"):
            signals["unreduced_fraction"] = self._is_unreduced(raw_answer, expected_value)

        return Analysis(
            question_id=question.id,
            answer_type=question.answer_type,
            submitted_answer=raw_answer,
            expected_answer=expected_raw,
            normalized_answer=self._normalize_for_display(submitted_value, raw_answer),
            is_correct=is_correct,
            parse_error=parse_error,
            blank=blank,
            step_checks=step_checks,
            first_error_step=first_error_step,
            signals=signals,
        )

    # -- helpers -----------------------------------------------------------
    def _parse(self, text: str, question: Question):
        if not text:
            return None, None
        try:
            value = parse_answer(text, question.answer_type, question.options)
        except AnswerParseError as exc:
            return None, str(exc)
        return value, None

    def _normalize_for_display(self, value, raw: str) -> str:
        if value is None:
            return raw.strip()
        if isinstance(value, dict):
            from .answers import format_polynomial

            return format_polynomial(value)
        if isinstance(value, Fraction):
            return str(value)
        return str(value)

    def _check_steps(self, question: Question, submission: Submission) -> tuple:
        submitted = {step.index: step.value for step in submission.steps}
        checks = []
        for step in question.solution_steps:
            given = submitted.get(step.index)
            if step.value is None:
                checks.append(StepCheck(index=step.index, expected=None, submitted=given, ok=None))
                continue
            if given is None or not str(given).strip():
                checks.append(StepCheck(index=step.index, expected=step.value, submitted=None, ok=None))
                continue
            try:
                expected_value = parse_answer(step.value, step.answer_type, question.options)
                given_value = parse_answer(given, step.answer_type, question.options)
            except AnswerParseError:
                checks.append(
                    StepCheck(index=step.index, expected=step.value, submitted=given, ok=None)
                )
                continue
            checks.append(
                StepCheck(
                    index=step.index,
                    expected=step.value,
                    submitted=given,
                    ok=equivalent(given_value, expected_value),
                )
            )
        return tuple(checks)

    def _trap_hits(
        self, question: Question, submission: Submission, submitted_value, step_checks
    ) -> tuple:
        hits: list[dict] = []
        if submitted_value is not None:
            hits.extend(self._match_traps(question.traps, question, submitted_value, "answer_trap"))
        submitted_steps = {step.index: step.value for step in submission.steps}
        for step in question.solution_steps:
            given = submitted_steps.get(step.index)
            if not given:
                continue
            try:
                given_value = parse_answer(given, step.answer_type, question.options)
            except AnswerParseError:
                continue
            hits.extend(
                self._match_traps(step.traps, question, given_value, "step_trap", step.index)
            )
        return tuple(hits)

    def _match_traps(
        self,
        traps: tuple,
        question: Question,
        value,
        source: str,
        step_index: Optional[int] = None,
    ) -> list:
        hits = []
        for trap in traps:
            answer_type = trap.answer_type or question.answer_type
            try:
                trap_value = parse_answer(trap.value, answer_type, question.options)
            except AnswerParseError:
                continue
            if equivalent(value, trap_value):
                hits.append(
                    {
                        "value": trap.value,
                        "code": trap.code,
                        "note": trap.note,
                        "confidence": trap.confidence,
                        "source": source,
                        "step_index": step_index,
                    }
                )
        return hits

    def _is_sign_flip(self, submitted, expected) -> bool:
        if isinstance(expected, Fraction) and isinstance(submitted, Fraction):
            return expected != 0 and submitted == -expected
        if isinstance(expected, dict) and isinstance(submitted, dict):
            if not expected:
                return False
            keys = set(expected) | set(submitted)
            return all(submitted.get(k, Fraction(0)) == -expected.get(k, Fraction(0)) for k in keys)
        return False

    def _is_near_miss(self, submitted, expected) -> bool:
        if not isinstance(expected, Fraction) or not isinstance(submitted, Fraction):
            return False
        if submitted == expected:
            return False
        diff = abs(submitted - expected)
        return diff <= self.config.near_miss_window and expected.denominator == 1

    def _matches_left_to_right(self, question: Question, submitted) -> bool:
        if not question.expression or not isinstance(submitted, Fraction):
            return False
        try:
            left_to_right = evaluate_infix(question.expression, left_to_right=True)
            with_precedence = evaluate_infix(question.expression)
        except AnswerParseError:
            return False
        if left_to_right == with_precedence:
            return False
        return submitted == left_to_right

    def _is_unreduced(self, raw: str, expected) -> bool:
        if not isinstance(expected, Fraction) or expected.denominator == 1:
            return False
        try:
            parsed = parse_number(raw)
        except AnswerParseError:
            return False
        if parsed != expected:
            return False
        text = raw.replace(" ", "")
        return "/" in text and text != f"{expected.numerator}/{expected.denominator}"
