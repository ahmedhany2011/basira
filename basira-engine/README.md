# BASIRA engine

A Python package that does the thinking behind BASIRA: it marks a student's
answer, works out *why* the answer is wrong, tracks how well each concept is
known, chooses the next question and builds a personal learning path.

It is self-contained. Standard library only (SQLite ships with Python), no web
framework, no network calls. The site or a server calls into it; it never calls
out.

The content is Egyptian first-secondary maths, written in Arabic:
order of operations, fractions, algebraic fractions, linear equations, powers,
exponent laws, algebraic expressions and integer operations.

## What it does

One attempt goes through this loop:

```
answer + steps
      |
      v
answer_analyzer ..... is it correct? where did the first step go wrong?
      |
      v
error_classifier .... one of 7 error codes, each with a confidence
      |
      v
attempts + error_records ..... stored
      |
      v
mastery_engine ...... score moves up or down, and decays with time
      |
      v
adaptive_engine ..... next question
recommendation ...... learning path, reordered after every session
```

## Folder layout

```
basira-engine/
├── README.md
├── pyproject.toml            build backend + pytest config
├── setup.cfg                 packaging metadata and package data
├── setup.py                  one-line shim for older setuptools
├── pytest.ini
├── requirements.txt          pytest only; runtime needs nothing
├── basira_engine/
│   ├── __init__.py           public exports
│   ├── answers.py            parsing: numbers, fractions, polynomials, powers, choices
│   ├── models.py             dataclasses for every record + the 7 error codes
│   ├── db.py                 SQLite connection and the whole data layer
│   ├── schema.sql            the schema, applied by Database.initialize()
│   ├── answer_analyzer.py    correctness, step checks, signals (sign flip, near miss, LTR)
│   ├── error_classifier.py   7 error codes with confidence
│   ├── mastery_engine.py     score updates, decay, levels
│   ├── knowledge_graph.py    concepts, prerequisites, ordering, readiness
│   ├── adaptive_engine.py    next-question selection
│   ├── recommendation.py     learning path build, versioning, rendering
│   ├── assessment.py         one attempt wired end to end (the entry point)
│   ├── seed.py               loads data/*.json into a database, also a CLI
│   ├── demo.py               scripted session, prints diagnosis, mastery and path
│   └── data/
│       ├── concepts.json             8 concepts
│       ├── concept_relations.json    10 prerequisite edges
│       └── questions/                48 questions, 6 per concept, with steps
└── tests/                    11 files, 288 tests
```

## Install and run

Python 3.9 or newer.

```bash
cd basira-engine
python3 -m pip install -r requirements.txt   # pytest, for the tests
python3 -m pip install -e .                  # optional
# if pip tries to download a newer setuptools and there is no network,
# add --no-build-isolation to use the one already installed
```

Seed a database file and run the scripted demo:

```bash
python3 -m basira_engine.seed --db basira.sqlite3 --force
python3 -m basira_engine.demo
```

Run the tests:

```bash
python3 -m pytest
# 288 passed
```

## Quick start

```python
from basira_engine import AssessmentService, Database, RecommendationEngine, seed_database

db = Database("basira.sqlite3")
seed_database(db)                                  # no-op if already seeded

student = db.get_or_create_student("STU-1042", "أحمد")
service = AssessmentService(db)

result = service.submit(
    student.id,
    "Q-OOO-001",                                   # 8 + 2 × 5
    answer="50",
    steps=[(1, "10")],
    time_spent_seconds=40,
)
result.is_correct          # False
result.primary_error       # 'order_of_operations'
result.mastery_after       # 0.0
result.next_question.question.id
print(result.feedback_ar)  # Arabic feedback with the correct steps

path = RecommendationEngine(db).build(student.id)
print(path.concept_ids)    # ('C01', 'C02', 'C03', ...) weakest first, prerequisites first
```

## Modules

| Module | Responsibility | Main entry points |
| --- | --- | --- |
| `answers` | Read what a student typed: Arabic-Indic digits, `−`, unreduced fractions, `8x-7`, `a^7`, option letters | `parse_answer`, `equivalent`, `evaluate_infix` |
| `answer_analyzer` | Correctness plus evidence: per-step checks, sign flip, near miss, left-to-right reading, known wrong answers | `AnswerAnalyzer.analyze` |
| `error_classifier` | Turn the evidence into codes and confidences | `ErrorClassifier.classify` |
| `mastery_engine` | Score per student and concept, with forgetting | `MasteryEngine.record`, `.get`, `.get_all`, `updated_score`, `apply_decay` |
| `knowledge_graph` | Prerequisites, topological order, readiness | `KnowledgeGraph.from_db`, `.topological_order`, `.is_ready`, `.path_to` |
| `adaptive_engine` | Next question: weakest ready concept, matching difficulty, no repeats | `AdaptiveEngine.select` |
| `recommendation` | Learning path, versioned and persisted | `RecommendationEngine.build`, `.regenerate`, `.active_path`, `.render` |
| `assessment` | The attempt pipeline a server calls | `AssessmentService.submit` |
| `db` | Schema and every SQL statement | `Database` |

## The seven error codes

The classifier collects evidence, keeps the strongest record per code, and
returns at most three, sorted by confidence. The first one is the primary
diagnosis. Below 0.50 the primary becomes `undetermined`.

| Code | Meaning | Typical evidence | Confidence |
| --- | --- | --- | --- |
| `order_of_operations` | Worked left to right, or in the written order | answer equals the left-to-right value of the question's expression; or a known wrong value | 0.90 |
| `sign_error` | Right size, wrong sign | answer is the negative of the correct one; or a known sign trap | 0.85 |
| `rule_application` | A rule applied to the wrong shape of problem | a known wrong value from that rule (for example `a^12` for `a^3 × a^4`) | 0.78 |
| `concept_misunderstanding` | The idea itself is wrong | a known wrong method (`2/5` for `1/2 + 1/3`), or 3+ failures in a row on the concept | 0.80 |
| `arithmetic_slip` | Method right, one calculation off | answer within 3 of the correct integer | 0.70 |
| `prerequisite_gap` | The failure sits in an earlier concept | a prerequisite below 0.40 while the topic itself is above 0.35 | 0.50 to 0.62 |
| `undetermined` | Not enough evidence | blank answer, unreadable answer, nothing matched | 0.35 to 0.45 |

A wrong value found at the exact step where the student went wrong scores 0.05
higher than the same value in the final answer, because the location is
evidence too. Blank and unreadable answers skip classification and return
`undetermined` alone.

Every question in the seed data carries its own traps: the wrong values a
student is likely to produce, each tagged with a code and a note. A trap can
sit on the final answer or on one solution step.

## Mastery

One score per student and concept, in `[0, 1]`.

```
alpha   = max(0.12, 0.35 - 0.02 × attempts) × (0.85 + 0.15 × difficulty)
score'  = score + alpha × (target - score)      target = 1 correct, 0 wrong
```

Early answers move the score a lot, later ones refine it, and harder questions
count for more. Between sessions the score decays exponentially:

```
score(t) = score × 0.5 ^ (days_since_practice / 21)
```

So a skill left alone for three weeks reads half of what it was. Decay is
applied when the score is read, not by a background job, so the stored number
never drifts out of date in a way that matters. Bands: `weak` under 0.40,
`developing` under 0.60, `proficient` under 0.85, `mastered` at 0.85 and above.

## Adaptive selection

1. Compute the effective mastery of every concept.
2. Keep the concepts whose prerequisites are all at 0.50 or above, and whose
   own score is below 0.85. Pick the weakest of those (ties by graph order).
   If nothing qualifies, fall back to the weakest concept overall.
3. Target difficulty from the score: below 0.40 gives difficulty 1, below 0.70
   gives 2, otherwise 3.
4. Drop questions from the last 5 attempts and questions already answered
   correctly, then rank by distance from the target difficulty, then by how
   often the question was seen, then by id.
5. If the concept has nothing left, move to the next weakest concept
   (`fallback_next_concept`). If everything is answered, offer a spaced review.

Selection is deterministic: the same state always gives the same question.

## Learning paths

A path is the gap list in teaching order, prerequisites before the concepts
that need them, cut to six steps by default. A concept is a gap below 0.60.

Each step gets a reason (`not_started`, `critical_gap`, `skill_decay`,
`needs_practice`), a target mastery of 0.75, and a set of question ids chosen
for the student's current difficulty. Every build writes a new version and
marks the previous path `superseded`, so the history of the plan is kept and
the active path is always the newest one.

```python
from basira_engine import RecommendationEngine

engine = RecommendationEngine(db)
path = engine.build(student.id)        # version 1
path = engine.regenerate(student.id)   # version 2, version 1 superseded
print(engine.render(path))
```

## Database

SQLite, foreign keys on, WAL for file databases. `Database.initialize()` runs
`schema.sql`, which is idempotent.

| Table | Holds |
| --- | --- |
| `students` | one row per learner, `external_id` unique |
| `concepts` | the 8 concepts, with Arabic and English names, difficulty, sort order |
| `concept_relations` | prerequisite edges, with a strength |
| `questions` | prompt, answer type, correct answer, difficulty, hint, solution steps, traps, options |
| `question_concepts` | many-to-many, with `is_primary` and a weight |
| `attempts` | every submission: answer, steps, correctness, time spent, timestamp |
| `error_records` | one row per diagnosis: code, confidence, step, evidence, note |
| `mastery` | score, attempts, correct, last practice, per student and concept |
| `learning_paths` | version, status (`active`, `superseded`, `completed`) |
| `recommendations` | the steps of a path: position, concept, reason, target, question ids, status |

Constraints do real work: error codes are checked against the seven, confidence
must be in `[0, 1]`, a mastery score is clamped, `(student, version)` is unique
on paths, `(path, position)` is unique on recommendations, and every child row
needs a real parent.

JSON columns (`solution_steps`, `traps`, `options`, `question_ids`,
`submitted_steps`) are parsed into dataclasses on read, so callers never handle
raw JSON.

## Seeded content

8 concepts, 10 prerequisite edges, 48 questions. Six questions per concept,
spread over the three difficulties (16 easy, 17 medium, 15 hard in total, at
least one of each per concept). Every question has a prompt, a hint, an Arabic
worked solution of one to four steps with the value at each step, and usually
two or three tagged traps.

Prerequisites, concept on the left, what it needs on the right:

```
C02 order of operations      <- C01
C03 fractions                <- C01
C04 powers                   <- C01
C06 algebraic expressions    <- C01, C02
C05 exponent laws            <- C04
C07 algebraic fractions      <- C03, C06
C08 linear equations         <- C01, C06
```

C01 is integer operations. The graph is acyclic, and `KnowledgeGraph.build`
refuses a cycle, a self-reference or an edge to a concept that does not exist.

## Tests

288 tests, all passing, no network and no fixtures outside `tmp_path`.

| File | Tests | Covers |
| --- | --- | --- |
| `test_answers.py` | 34 | parsing and normalisation |
| `test_data_integrity.py` | 29 | the seeded content, traps, steps, schema |
| `test_answer_analyzer.py` | 24 | correctness, steps, signals, trap matching |
| `test_error_classifier.py` | 24 | all seven codes, confidence, context, limits |
| `test_mastery_engine.py` | 33 | score maths, decay, levels, database round trip |
| `test_knowledge_graph.py` | 22 | ordering, readiness, cycles |
| `test_adaptive_engine.py` | 24 | difficulty, focus, exclusions, fallbacks |
| `test_recommendation.py` | 24 | path shape, reasons, regeneration, persistence |
| `test_database.py` | 42 | round trips, constraints, timestamps |
| `test_assessment_service.py` | 22 | the full attempt pipeline |
| `test_seed.py` | 10 | loaders, seeding, CLI |

## Wiring it to a server later

The engine is a library: no globals, no network, no clock of its own. The calls
that depend on time take an optional `now=`, which is how the tests travel
through a term in milliseconds.

```python
from fastapi import FastAPI
from pydantic import BaseModel
from basira_engine import (
    AdaptiveEngine, AssessmentService, Database, KnowledgeGraph,
    MasteryEngine, RecommendationEngine,
)

db = Database("basira.sqlite3")
graph = KnowledgeGraph.from_db(db)
mastery = MasteryEngine(db)
service = AssessmentService(db, graph=graph, mastery=mastery)
paths = RecommendationEngine(db, graph=graph, mastery=mastery)
app = FastAPI()

class AttemptIn(BaseModel):
    question_id: str
    answer: str = ""
    steps: list[tuple[int, str]] = []
    time_spent_seconds: int | None = None

@app.get("/students/{student_id}/next")
def next_question(student_id: int):
    selection = AdaptiveEngine(db, graph, mastery).select(student_id)
    return {
        "question_id": selection.question.id,
        "prompt": selection.question.prompt_ar,
        "difficulty": selection.question.difficulty,
        "concept": selection.concept_name_ar,
    }

@app.post("/students/{student_id}/attempts")
def submit(student_id: int, payload: AttemptIn):
    result = service.submit(
        student_id, payload.question_id,
        answer=payload.answer, steps=payload.steps,
        time_spent_seconds=payload.time_spent_seconds,
    )
    return {
        "correct": result.is_correct,
        "error": result.primary_error,
        "confidence": result.classification.primary.confidence if result.classification.primary else None,
        "mastery": result.mastery_after,
        "feedback": result.feedback_ar,
        "next_question": result.next_question.question.id if result.next_question else None,
    }

@app.get("/students/{student_id}/path")
def path(student_id: int):
    current = paths.active_path(student_id) or paths.build(student_id)
    return {
        "version": current.version,
        "steps": [
            {
                "concept": step.concept_name_ar,
                "reason": step.reason_code,
                "mastery": step.current_mastery,
                "target": step.target_mastery,
                "questions": list(step.question_ids),
            }
            for step in current.steps
        ],
    }
```

Notes for whoever wires it up:

- Build the engines once per process. They are stateless apart from the
  database handle, and the graph is cheap to build but not worth rebuilding per
  request.
- `sqlite3` connections are not shareable across threads. Either give each
  request its own `Database(path)` (WAL makes concurrent readers cheap), or use
  a lock around writes. For more than a classroom of traffic, swap `db.py` for
  a Postgres version: every SQL statement lives there and nothing else knows
  the storage.
- `isolation_level=None`, so each statement commits on its own. A submit that
  must be all-or-nothing (attempt plus error records plus mastery) should be
  wrapped in `BEGIN`/`COMMIT`; the statements are already in the right order.
- Student identity stays outside the engine: pass whatever `students.id` your
  auth layer owns. `external_id` is there for the school's own id.
- `seed.py` is the only writer of content. To add questions, add a JSON file
  under `data/questions/` and run the CLI with `--force`, or insert through
  `Database.create_question`.

## Known limits

- The classifier is rule based. It is right about the seeded traps and the
  three signals; it cannot read a free-form solution that takes an unusual
  route. That is the hook for a model later: `Analysis.signals` and the
  per-step checks are the input such a model would want.
- One variable, one letter, powers up to what the polynomial parser accepts.
  No multi-variable expressions, no trigonometry, no geometry.
- Arabic feedback is templated per error code, not generated.
- The seeded bank is 48 questions. Enough for a full path and for tests, not
  enough for a term.
