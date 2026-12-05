"""Load the seeded concepts and questions into a database.

Run it directly::

    python -m basira_engine.seed --db basira.sqlite3 --force
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Iterable, Optional

from .db import DEFAULT_DB_PATH, Database, to_iso
from .models import Concept, ConceptRelation, Question, SolutionStep, Trap

DATA_DIR = Path(__file__).with_name("data")
QUESTIONS_DIR = DATA_DIR / "questions"

CLEAR_ORDER = (
    "recommendations",
    "learning_paths",
    "error_records",
    "attempts",
    "mastery",
    "question_concepts",
    "questions",
    "concept_relations",
    "concepts",
    "students",
)


def _read_json(path: Path) -> list:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def load_concepts(data_dir: Optional[Path] = None) -> list:
    data_dir = data_dir or DATA_DIR
    return [
        Concept(
            id=item["id"],
            slug=item["slug"],
            name_ar=item["name_ar"],
            name_en=item["name_en"],
            description_ar=item.get("description_ar", ""),
            difficulty=int(item.get("difficulty", 2)),
            sort_order=int(item.get("sort_order", 100)),
        )
        for item in _read_json(data_dir / "concepts.json")
    ]


def load_relations(data_dir: Optional[Path] = None) -> list:
    data_dir = data_dir or DATA_DIR
    return [
        ConceptRelation(
            concept_id=item["concept_id"],
            prerequisite_id=item["prerequisite_id"],
            strength=float(item.get("strength", 1.0)),
        )
        for item in _read_json(data_dir / "concept_relations.json")
    ]


def question_from_dict(data: dict) -> Question:
    steps = [
        SolutionStep(
            index=int(step.get("index", index + 1)),
            text_ar=step.get("text_ar", step.get("text", "")),
            expression=step.get("expression", ""),
            value=None if step.get("value") is None else str(step["value"]),
            answer_type=step.get("answer_type", data["answer_type"]),
            traps=tuple(Trap.from_dict(t) for t in step.get("traps", [])),
        )
        for index, step in enumerate(data.get("solution_steps", []))
    ]
    return Question(
        id=data["id"],
        concept_id=data["concept_id"],
        prompt_ar=data["prompt_ar"],
        answer_type=data["answer_type"],
        correct_answer=str(data["correct_answer"]),
        difficulty=int(data.get("difficulty", 2)),
        hint_ar=data.get("hint_ar", ""),
        solution_steps=tuple(steps),
        expression=data.get("expression"),
        options=tuple(data.get("options", [])),
        traps=tuple(Trap.from_dict(t) for t in data.get("traps", [])),
        source=data.get("source", "seed"),
        created_at=to_iso(),
    )


def load_questions(data_dir: Optional[Path] = None) -> list:
    data_dir = data_dir or DATA_DIR
    questions = []
    for path in sorted((data_dir / "questions").glob("*.json")):
        questions.extend(question_from_dict(item) for item in _read_json(path))
    return questions


def clear(db: Database) -> None:
    for table in CLEAR_ORDER:
        db.conn.execute(f"DELETE FROM {table}")


def seed_database(db: Database, reset: bool = False) -> dict:
    if reset:
        clear(db)
    elif db.count_rows("concepts"):
        return {
            "concepts": db.count_rows("concepts"),
            "relations": db.count_rows("concept_relations"),
            "questions": db.count_rows("questions"),
            "seeded": False,
        }

    concepts = load_concepts()
    relations = load_relations()
    questions = load_questions()

    for concept in concepts:
        db.create_concept(
            concept_id=concept.id,
            slug=concept.slug,
            name_ar=concept.name_ar,
            name_en=concept.name_en,
            description_ar=concept.description_ar,
            difficulty=concept.difficulty,
            sort_order=concept.sort_order,
        )
    for relation in relations:
        db.create_relation(relation.concept_id, relation.prerequisite_id, relation.strength)
    for question in questions:
        db.create_question(question)

    return {
        "concepts": len(concepts),
        "relations": len(relations),
        "questions": len(questions),
        "seeded": True,
    }


def ensure_seeded(db: Database) -> dict:
    return seed_database(db, reset=False)


def main(argv: Optional[Iterable[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Seed the BASIRA database")
    parser.add_argument("--db", default=str(DEFAULT_DB_PATH), help="path to the sqlite file")
    parser.add_argument("--force", action="store_true", help="clear existing data first")
    args = parser.parse_args(list(argv) if argv is not None else None)

    database = Database(args.db)
    try:
        result = seed_database(database, reset=args.force)
    finally:
        database.close()
    print(
        f"seeded={result['seeded']} concepts={result['concepts']} "
        f"relations={result['relations']} questions={result['questions']}"
    )
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
