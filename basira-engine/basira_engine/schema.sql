-- BASIRA engine schema (SQLite)
-- Every table is created with IF NOT EXISTS so initialize() is idempotent.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS students (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    external_id     TEXT    NOT NULL UNIQUE,
    name            TEXT    NOT NULL,
    grade           TEXT    NOT NULL DEFAULT 'first_secondary',
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS concepts (
    id              TEXT    PRIMARY KEY,
    slug            TEXT    NOT NULL UNIQUE,
    name_ar         TEXT    NOT NULL,
    name_en         TEXT    NOT NULL,
    description_ar  TEXT    NOT NULL DEFAULT '',
    difficulty      INTEGER NOT NULL DEFAULT 2 CHECK (difficulty BETWEEN 1 AND 3),
    sort_order      INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS concept_relations (
    concept_id      TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    prerequisite_id TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    strength        REAL    NOT NULL DEFAULT 1.0 CHECK (strength > 0 AND strength <= 1),
    PRIMARY KEY (concept_id, prerequisite_id),
    CHECK (concept_id <> prerequisite_id)
);

CREATE TABLE IF NOT EXISTS questions (
    id              TEXT    PRIMARY KEY,
    concept_id      TEXT    NOT NULL REFERENCES concepts(id) ON DELETE RESTRICT,
    prompt_ar       TEXT    NOT NULL,
    answer_type     TEXT    NOT NULL CHECK (answer_type IN ('number','fraction','expression','power','choice')),
    correct_answer  TEXT    NOT NULL,
    difficulty      INTEGER NOT NULL DEFAULT 2 CHECK (difficulty BETWEEN 1 AND 3),
    hint_ar         TEXT    NOT NULL DEFAULT '',
    solution_steps  TEXT    NOT NULL DEFAULT '[]',
    expression      TEXT,
    options         TEXT    NOT NULL DEFAULT '[]',
    traps           TEXT    NOT NULL DEFAULT '[]',
    source          TEXT    NOT NULL DEFAULT 'seed',
    created_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS question_concepts (
    question_id     TEXT    NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    concept_id      TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    is_primary      INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
    weight          REAL    NOT NULL DEFAULT 1.0 CHECK (weight > 0 AND weight <= 1),
    PRIMARY KEY (question_id, concept_id)
);

CREATE TABLE IF NOT EXISTS attempts (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id          INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    question_id         TEXT    NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    submitted_answer    TEXT    NOT NULL DEFAULT '',
    submitted_steps     TEXT    NOT NULL DEFAULT '[]',
    is_correct          INTEGER NOT NULL CHECK (is_correct IN (0,1)),
    time_spent_seconds  INTEGER,
    created_at          TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS error_records (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id      INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    student_id      INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    concept_id      TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    error_code      TEXT    NOT NULL CHECK (error_code IN (
                        'concept_misunderstanding',
                        'rule_application',
                        'arithmetic_slip',
                        'order_of_operations',
                        'sign_error',
                        'prerequisite_gap',
                        'undetermined')),
    confidence      REAL    NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    step_index      INTEGER,
    source          TEXT    NOT NULL DEFAULT '',
    evidence        TEXT    NOT NULL DEFAULT '',
    note            TEXT    NOT NULL DEFAULT '',
    created_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS mastery (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id          INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    concept_id          TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    score               REAL    NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 1),
    attempts_count      INTEGER NOT NULL DEFAULT 0,
    correct_count       INTEGER NOT NULL DEFAULT 0,
    last_practiced_at   TEXT,
    updated_at          TEXT    NOT NULL,
    UNIQUE (student_id, concept_id)
);

CREATE TABLE IF NOT EXISTS learning_paths (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL DEFAULT 1,
    status          TEXT    NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','superseded','completed')),
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    notes           TEXT    NOT NULL DEFAULT '',
    UNIQUE (student_id, version)
);

CREATE TABLE IF NOT EXISTS recommendations (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    path_id                 INTEGER NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
    position                INTEGER NOT NULL,
    concept_id              TEXT    NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    reason_code             TEXT    NOT NULL,
    reason_text             TEXT    NOT NULL DEFAULT '',
    target_mastery          REAL    NOT NULL DEFAULT 0.75,
    recommended_questions   INTEGER NOT NULL DEFAULT 3,
    question_ids            TEXT    NOT NULL DEFAULT '[]',
    status                  TEXT    NOT NULL DEFAULT 'pending'
                                CHECK (status IN ('pending','in_progress','done','skipped')),
    created_at              TEXT    NOT NULL,
    UNIQUE (path_id, position)
);

CREATE INDEX IF NOT EXISTS idx_attempts_student      ON attempts (student_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_question     ON attempts (question_id);
CREATE INDEX IF NOT EXISTS idx_errors_student        ON error_records (student_id, created_at);
CREATE INDEX IF NOT EXISTS idx_errors_attempt        ON error_records (attempt_id);
CREATE INDEX IF NOT EXISTS idx_errors_code           ON error_records (student_id, error_code);
CREATE INDEX IF NOT EXISTS idx_mastery_student       ON mastery (student_id);
CREATE INDEX IF NOT EXISTS idx_paths_student         ON learning_paths (student_id, status);
CREATE INDEX IF NOT EXISTS idx_recs_path             ON recommendations (path_id, position);
CREATE INDEX IF NOT EXISTS idx_questions_concept     ON questions (concept_id, difficulty);
