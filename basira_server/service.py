"""The layer between HTTP and the engine.

Every request opens its own ``Database``: sqlite3 connections are not shareable
across threads and the server is threaded. WAL mode (set by the engine for file
databases) keeps concurrent readers cheap.

Nothing here invents learning logic. Correctness, the error diagnosis, mastery,
question selection and the learning path all come from ``basira_engine``; this
module only resolves students, calls the engine and shapes JSON.
"""
from __future__ import annotations

import threading
from typing import Any, Optional

from basira_engine import (
    AdaptiveEngine,
    AssessmentService,
    Database,
    KnowledgeGraph,
    MasteryEngine,
    RecommendationEngine,
    seed_database,
)
from basira_engine.mastery_engine import level_for, level_label_ar
from basira_engine.models import ERROR_CODES

ERROR_LABELS_AR = {
    "concept_misunderstanding": "فهم خاطئ للمفهوم",
    "rule_application": "تطبيق قاعدة في موضع لا تنطبق عليه",
    "arithmetic_slip": "زلّة حسابية",
    "order_of_operations": "ترتيب العمليات",
    "sign_error": "خطأ في الإشارة",
    "prerequisite_gap": "فجوة في مفهوم أساسي سابق",
    "undetermined": "خطأ لم يُحدَّد نوعه",
}


class ServiceError(Exception):
    """An error with an HTTP status the request handler can send back."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _level_payload(score: float) -> dict:
    level = level_for(score)
    return {"level": level, "level_ar": level_label_ar(level)}


def _step_payload(step: Any) -> dict:
    return {
        "index": step.index,
        "text": step.text_ar,
        "expression": step.expression,
        "value": step.value,
    }


def _question_payload(question: Any, graph: KnowledgeGraph) -> dict:
    """What the client needs to render and answer a question.

    ``correct_answer`` and the trap table stay on the server: they are the
    answer key.
    """
    return {
        "id": question.id,
        "concept_id": question.concept_id,
        "concept_name_ar": graph.name(question.concept_id),
        "prompt": question.prompt_ar,
        "answer_type": question.answer_type,
        "difficulty": question.difficulty,
        "hint": question.hint_ar,
        "expression": question.expression,
        "options": [dict(option) for option in question.options],
        "steps": [_step_payload(step) for step in question.solution_steps],
    }


SELECTION_REASON_AR = {
    "weakest_ready_concept": "هذا أضعف مفهوم أنت جاهز له الآن، وكل ما يعتمد عليه في مكانه.",
    "target_concept": "اخترت هذا المفهوم بنفسك، والسؤال يناسب مستواك الحالي فيه.",
    "fallback_next_concept": "انتهت أسئلة المفهوم الحالي، فانتقلنا إلى المفهوم التالي الأضعف.",
    "spaced_review": "مراجعة متباعدة: حان وقت تثبيت ما تعلمته سابقًا.",
    "all_mastered": "أتقنت كل المفاهيم المتاحة، فهذه مراجعة نهائية.",
}


def _selection_payload(selection: Any, graph: KnowledgeGraph) -> dict:
    return {
        "question": _question_payload(selection.question, graph),
        "concept_id": selection.concept_id,
        "concept_name_ar": selection.concept_name_ar,
        "reason": selection.reason,
        "reason_ar": SELECTION_REASON_AR.get(selection.reason, selection.reason),
        "desired_difficulty": selection.desired_difficulty,
        "mastery": round(selection.mastery, 4),
        "candidates_considered": selection.candidates_considered,
    }


def _diagnosis_payload(diagnosis: Any) -> dict:
    return {
        "code": diagnosis.code,
        "label_ar": ERROR_LABELS_AR.get(diagnosis.code, diagnosis.code),
        "confidence": round(diagnosis.confidence, 4),
        "note": diagnosis.note,
        "evidence": diagnosis.evidence,
        "step_index": diagnosis.step_index,
        "source": diagnosis.source,
    }


class BasiraService:
    def __init__(self, db_path: str):
        self.db_path = db_path
        self._seed_lock = threading.Lock()
        self.seed_report = self._seed()

    # -- infrastructure ----------------------------------------------------
    def _seed(self) -> dict:
        with self._seed_lock:
            db = Database(self.db_path)
            try:
                return seed_database(db)
            finally:
                db.close()

    def connect(self) -> Database:
        return Database(self.db_path)

    def _graph(self, db: Database) -> KnowledgeGraph:
        return KnowledgeGraph.from_db(db)

    # -- content -----------------------------------------------------------
    def content(self, db: Database) -> dict:
        graph = self._graph(db)
        concepts = []
        for concept_id in graph.topological_order():
            concept = graph.concept(concept_id)
            concepts.append(
                {
                    "id": concept.id,
                    "name_ar": concept.name_ar,
                    "name_en": concept.name_en,
                    "difficulty": concept.difficulty,
                    "prerequisites": graph.prerequisites(concept_id),
                }
            )
        return {
            "concepts": concepts,
            "error_codes": [
                {"code": code, "label_ar": ERROR_LABELS_AR.get(code, code)} for code in ERROR_CODES
            ],
            "questions": db.count_questions(),
            "edges": len(db.list_relations()),
        }

    # -- students ----------------------------------------------------------
    def create_student(self, db: Database, payload: dict) -> dict:
        name = (payload.get("name") or "").strip()
        if len(name) < 2:
            raise ServiceError(400, "name is required (at least 2 characters)")
        external_id = (payload.get("external_id") or "").strip() or None
        grade = (payload.get("grade") or "first_secondary").strip()
        if external_id:
            student = db.get_or_create_student(external_id, name, grade)
        else:
            existing = [s for s in db.list_students() if s.name == name]
            student = existing[0] if existing else db.create_student(name=name, grade=grade)
        return self.student_payload(db, student.id)

    def list_students(self, db: Database) -> dict:
        rows = db.list_students()
        return {"students": [self._student_row(row) for row in rows]}

    def _student_row(self, student: Any) -> dict:
        return {
            "id": student.id,
            "external_id": student.external_id,
            "name": student.name,
            "grade": student.grade,
            "created_at": student.created_at,
        }

    def student_payload(self, db: Database, student_id: int) -> dict:
        student = db.get_student(student_id)
        mastery = MasteryEngine(db)
        scores = mastery.get_all(student_id)
        attempts = db.count_attempts(student_id)
        return {
            "student": self._student_row(student),
            "attempts": attempts,
            "average_mastery": round(sum(scores.values()) / len(scores), 4) if scores else 0.0,
        }

    def _require_student(self, db: Database, student_id: Any) -> Any:
        try:
            sid = int(student_id)
        except (TypeError, ValueError):
            raise ServiceError(400, "student id must be an integer")
        try:
            return db.get_student(sid)
        except Exception:
            raise ServiceError(404, "no such student: %s" % sid)

    # -- questions ---------------------------------------------------------
    def next_question(self, db: Database, student_id: Any, concept: Optional[str] = None) -> dict:
        student = self._require_student(db, student_id)
        graph = self._graph(db)
        if concept and concept not in graph:
            raise ServiceError(404, "no such concept: %s" % concept)
        engine = AdaptiveEngine(db, graph, MasteryEngine(db))
        try:
            selection = engine.select(student.id, target_concept=concept)
        except Exception as exc:  # nothing left to ask in the whole bank
            raise ServiceError(409, "no question available: %s" % exc)
        return _selection_payload(selection, graph)

    # -- attempts ----------------------------------------------------------
    def submit(self, db: Database, student_id: Any, payload: dict) -> dict:
        student = self._require_student(db, student_id)
        question_id = (payload.get("question_id") or "").strip()
        if not question_id:
            raise ServiceError(400, "question_id is required")
        try:
            db.get_question(question_id)
        except Exception:
            raise ServiceError(404, "no such question: %s" % question_id)

        steps = payload.get("steps") or []
        pairs = []
        for step in steps:
            if isinstance(step, dict):
                pairs.append((int(step.get("index", 0)), str(step.get("value", ""))))
            elif isinstance(step, (list, tuple)) and len(step) >= 2:
                pairs.append((int(step[0]), str(step[1])))
        time_spent = payload.get("time_spent_seconds")
        if time_spent is not None:
            try:
                time_spent = int(time_spent)
            except (TypeError, ValueError):
                raise ServiceError(400, "time_spent_seconds must be an integer")

        graph = self._graph(db)
        service = AssessmentService(db, graph=graph)
        try:
            result = service.submit(
                student.id,
                question_id,
                answer=str(payload.get("answer", "")),
                steps=pairs,
                time_spent_seconds=time_spent,
            )
        except Exception as exc:
            raise ServiceError(400, "could not mark the answer: %s" % exc)

        classification = result.classification
        primary = classification.primary
        return {
            "attempt_id": result.attempt_id,
            "question_id": result.question_id,
            "concept_id": result.concept_id,
            "concept_name_ar": result.concept_name_ar,
            "correct": result.is_correct,
            "answer": payload.get("answer", ""),
            "diagnosis": {
                "primary": _diagnosis_payload(primary) if primary else None,
                "code": result.primary_error,
                "label_ar": ERROR_LABELS_AR.get(result.primary_error or "", None),
                "confidence": round(primary.confidence, 4) if primary else None,
                "all": [_diagnosis_payload(d) for d in classification.diagnoses],
            },
            "mastery_before": result.mastery_before,
            "mastery_after": result.mastery_after,
            **_level_payload(result.mastery_after),
            "first_error_step": result.analysis.first_error_step,
            "feedback_ar": result.feedback_ar,
            "next_question": _selection_payload(result.next_question, graph)
            if result.next_question
            else None,
        }

    def history(self, db: Database, student_id: Any, limit: int = 20) -> dict:
        student = self._require_student(db, student_id)
        rows = db.list_attempts(student.id, limit=limit)
        attempts = []
        for attempt in rows:
            question = db.get_question(attempt.question_id)
            errors = db.list_error_records(student.id, concept_id=question.concept_id, limit=100)
            mine = [e for e in errors if e.attempt_id == attempt.id]
            attempts.append(
                {
                    "attempt_id": attempt.id,
                    "question_id": attempt.question_id,
                    "concept_id": question.concept_id,
                    "concept_name_ar": question.concept_id,
                    "answer": attempt.submitted_answer,
                    "correct": attempt.is_correct,
                    "created_at": attempt.created_at,
                    "errors": [
                        {"code": e.error_code, "confidence": e.confidence, "step_index": e.step_index}
                        for e in mine
                    ],
                }
            )
        return {"student_id": student.id, "attempts": attempts}

    # -- concept map -------------------------------------------------------
    def concept_map(self, db: Database, student_id: Any) -> dict:
        student = self._require_student(db, student_id)
        graph = self._graph(db)
        mastery = MasteryEngine(db)
        scores = mastery.get_all(student.id)
        details = {d.concept_id: d for d in mastery.summary(student.id)}
        counts = db.error_code_counts(student.id)
        nodes = []
        for concept_id in graph.topological_order():
            score = scores.get(concept_id, 0.0)
            detail = details.get(concept_id)
            nodes.append(
                {
                    "id": concept_id,
                    "name_ar": graph.name(concept_id),
                    "mastery": round(score, 4),
                    **_level_payload(score),
                    "attempts": detail.attempts if detail else 0,
                    "correct": detail.correct if detail else 0,
                    "decayed": bool(detail.decayed) if detail else False,
                    "prerequisites": graph.prerequisites(concept_id),
                    "dependents": graph.dependents(concept_id),
                    "ready": graph.is_ready(concept_id, scores),
                    "blocked_by": graph.blocked_by(concept_id, scores),
                    "is_gap": score < 0.60,
                }
            )
        return {
            "student_id": student.id,
            "concepts": nodes,
            "edges": [
                {"from": relation.prerequisite_id, "to": relation.concept_id, "strength": relation.strength}
                for relation in db.list_relations()
            ],
            "error_profile": counts,
            "average_mastery": round(sum(scores.values()) / len(scores), 4) if scores else 0.0,
        }

    # -- learning path -----------------------------------------------------
    def learning_path(self, db: Database, student_id: Any, rebuild: bool = False) -> dict:
        student = self._require_student(db, student_id)
        graph = self._graph(db)
        engine = RecommendationEngine(db, graph=graph)
        path = None
        if rebuild:
            path = engine.regenerate(student.id)
        else:
            path = engine.active_path(student.id) or engine.build(student.id)
        return self._path_payload(path)

    def _path_payload(self, path: Any) -> dict:
        return {
            "path_id": path.id,
            "student_id": path.student_id,
            "version": path.version,
            "status": path.status,
            "created_at": path.created_at,
            "steps": [
                {
                    "position": step.position,
                    "concept_id": step.concept_id,
                    "concept_name_ar": step.concept_name_ar,
                    "reason": step.reason_code,
                    "reason_text": step.reason_text,
                    "mastery": round(step.current_mastery, 4),
                    "target": step.target_mastery,
                    "questions": list(step.question_ids),
                }
                for step in path.steps
            ],
        }

    # -- progress / report -------------------------------------------------
    def progress(self, db: Database, student_id: Any) -> dict:
        student = self._require_student(db, student_id)
        graph = self._graph(db)
        mastery = MasteryEngine(db)
        scores = mastery.get_all(student.id)
        details = mastery.summary(student.id)
        attempts = db.list_attempts(student.id, limit=200)
        correct = sum(1 for attempt in attempts if attempt.is_correct)
        total = len(attempts)
        active = db.get_active_path(student.id)
        recent = []
        for attempt in attempts[:10]:
            question = db.get_question(attempt.question_id)
            recent.append(
                {
                    "attempt_id": attempt.id,
                    "question_id": attempt.question_id,
                    "concept_id": question.concept_id,
                    "concept_name_ar": graph.name(question.concept_id),
                    "prompt": question.prompt_ar,
                    "answer": attempt.submitted_answer,
                    "correct": attempt.is_correct,
                    "created_at": attempt.created_at,
                }
            )
        weakest = sorted(scores.items(), key=lambda kv: kv[1])[:3]
        return {
            "student": self._student_row(student),
            "attempts": total,
            "correct": correct,
            "accuracy": round(correct / total, 4) if total else 0.0,
            "average_mastery": round(sum(scores.values()) / len(scores), 4) if scores else 0.0,
            "mastery": [
                {
                    "concept_id": d.concept_id,
                    "name_ar": graph.name(d.concept_id),
                    "score": round(d.score, 4),
                    "level": d.level,
                    "level_ar": level_label_ar(d.level),
                    "attempts": d.attempts,
                    "correct": d.correct,
                    "last_practiced_at": d.last_practiced_at,
                }
                for d in details
            ],
            "weakest": [
                {"concept_id": cid, "name_ar": graph.name(cid), "mastery": round(score, 4)}
                for cid, score in weakest
            ],
            "error_profile": db.error_code_counts(student.id),
            "recent_attempts": recent,
            "path_version": active.version if active else None,
        }
