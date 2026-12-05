"""A scripted session, useful as a smoke test.

    python -m basira_engine.demo

It seeds an in-memory database, has a made-up student answer a few questions
(some wrong on purpose) and prints the diagnosis, the mastery table and the
learning path.
"""
from __future__ import annotations

from .adaptive_engine import AdaptiveEngine
from .assessment import AssessmentService
from .db import Database
from .knowledge_graph import KnowledgeGraph
from .mastery_engine import MasteryEngine, level_label_ar
from .recommendation import RecommendationEngine
from .seed import seed_database

ANSWERS = [
    ("Q-INT-001", "0", []),
    ("Q-INT-002", "-22", []),
    ("Q-OOO-001", "50", []),
    ("Q-OOO-003", "63", [(1, "3"), (2, "9"), (3, "36")]),
    ("Q-POW-002", "-9", []),
    ("Q-FRC-001", "5/6", []),
    ("Q-ALG-002", "8x+2", [(1, "8x-12")]),
    ("Q-LIN-001", "9", []),
]


def main() -> int:
    db = Database(":memory:")
    seed_database(db)
    student = db.create_student("DEMO-1", "طالب تجريبي")
    service = AssessmentService(db)
    graph = KnowledgeGraph.from_db(db)

    print(f"student: {student.name} ({student.external_id})")
    for question_id, answer, steps in ANSWERS:
        result = service.submit(student.id, question_id, answer=answer, steps=steps)
        status = "correct" if result.is_correct else f"error={result.primary_error}"
        print(
            f"  {question_id:12s} answer={answer!r:10s} -> {status}"
            f"  mastery {result.mastery_before:.2f} -> {result.mastery_after:.2f}"
        )

    print("\nmastery:")
    mastery = MasteryEngine(db)
    for detail in mastery.summary(student.id):
        print(
            f"  {detail.concept_id} {graph.name(detail.concept_id):32s}"
            f" {detail.score:.2f} ({level_label_ar(detail.level)})"
        )

    print("\nnext question:", end=" ")
    selection = AdaptiveEngine(db, graph, mastery).select(student.id)
    if selection:
        print(
            f"{selection.question.id} ({selection.concept_name_ar}, "
            f"difficulty {selection.question.difficulty}, reason {selection.reason})"
        )
    else:
        print("none")

    path = RecommendationEngine(db, graph, mastery).build(student.id)
    print("\n" + RecommendationEngine(db, graph, mastery).render(path))
    print("\nerror profile:", service.error_profile(student.id))
    db.close()
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
