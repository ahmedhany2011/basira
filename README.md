# BASIRA — بصيرة

> **ملخص بالعربية:** بَصيرة منصة تعليمية للرياضيات (الصف الأول الثانوي) لا تكتفي بتصحيح الإجابة، بل تحلّل *سبب* الخطأ: أي خطوة وقع فيها الطالب، ونوع الخطأ وثقته، وأي مفهوم أساسي سابق يحتاج إصلاحًا. هذا المستودع يحتوي محرّك التعلّم بلغة Python مع قاعدة بيانات SQLite، وخادم ويب يعرض الموقع نفسه ويقدّم واجهة JSON، ونظام حسابات حقيقي بجلسات آمنة. التشغيل بأمر واحد، والاختبارات الآلية مرفقة. النسخة تجريبية: كل الحسابات والبيانات وهمية.

BASIRA is a learning platform for Egyptian first-secondary maths. It does not
stop at "right or wrong": it works out **why** an answer is wrong — which
solution step broke, which of seven error types it is and how confident the
evidence is — then tracks mastery per concept, picks the next question from that
evidence, and rebuilds a personal learning path.

This repository is the Python build: the analysis engine, a SQLite data layer,
a JSON API, real accounts, and the web front end served from the same origin.

---

## 1. What it does

```
student's answer + the step they point at
              │
              ▼
   answer_analyzer      is it correct? which step went wrong? (sign flip, near
              │         miss, left-to-right reading, known wrong values)
              ▼
   error_classifier     one of 7 codes with a confidence, e.g.
              │         order_of_operations 0.90, sign_error 0.85,
              │         prerequisite_gap 0.50–0.62, undetermined 0.35–0.45
              ▼
   attempts + error_records  (SQLite)
              │
              ▼
   mastery_engine       score in [0,1] per concept, moves with each answer and
              │         decays with time (half-life 21 days)
              ▼
   adaptive_engine      next question: weakest concept you are ready for, at a
   recommendation       difficulty that matches, never a repeat → learning path,
                        versioned, rebuilt after every session
```

Every question in the seeded bank carries its own worked solution steps and its
own tagged wrong answers, which is what makes step-level diagnosis possible
without a model.

## 2. Architecture

```
browser (Arabic RTL site)
   │  same origin, no CORS
   ▼
waitress  ──►  basira_server/app.py   WSGI app
                   ├── /api/*        JSON API, session cookie required
                   └── everything else → site/  (static files)
                        │
                        ▼
                basira_server/service.py   students, attempts, map, path, progress
                        │
                        ▼
                basira_engine (this repo: basira-engine/)
                   ├── answer_analyzer / error_classifier
                   ├── mastery_engine / adaptive_engine / recommendation
                   └── db.py  ──►  SQLite (WAL)
```

| Layer | Files | Responsibility |
| --- | --- | --- |
| Web | `basira_server/app.py`, `server.py` | WSGI routing, auth gate, static files, security headers |
| Auth | `basira_server/auth.py` | PBKDF2 passwords, session tokens, rate limiting |
| Domain glue | `basira_server/service.py` | resolves the signed-in student, calls the engine, shapes JSON |
| Engine | `basira-engine/basira_engine/` | correctness, diagnosis, mastery, selection, paths |
| Data | `basira_engine/db.py`, `schema.sql` | 10 tables, all SQL in one module |
| Front end | `site/` | the site; `site/js/api.js` switches it to the API |

The front end is the same static site that runs on GitHub Pages, plus one
adapter: served by this server, `site/js/api.js` detects the API and routes
accounts, the quiz, and the analysis pages through it. Opened as a plain file,
the adapter stays off and the site falls back to `localStorage`, so nothing
breaks for the static deployment.

## 3. Run it locally

Requirements: Python 3.9+. One dependency (waitress). Nothing else.

```bash
# 1. get the code
cd basira-python            # the folder you extracted

# 2. install the one dependency
python3 -m pip install -r requirements.txt

# 3. run
python3 -m basira_server --db basira.sqlite3 --port 8000

# 4. open
#    http://127.0.0.1:8000/
```

The database file is created and seeded on first start (8 concepts, 10
prerequisite edges, 48 questions, 2 demo accounts). The engine is found
automatically in `basira-engine/`; set `BASIRA_ENGINE=/path` to point elsewhere.

Options: `--db`, `--port`, `--host` (`0.0.0.0` to expose on the LAN), `--site`,
`--threads`, `--no-signup`.

Reset everything: delete `basira.sqlite3` and start again.

### Demo accounts

| email | password | history |
| --- | --- | --- |
| `demo@basira.example` | `basira-demo-2026` | mixed performance, several error types |
| `demo2@basira.example` | `basira-demo-2026` | stronger performance |

Both are created on first start, marked as demo accounts, and the site shows a
banner on every page saying the accounts and data are fake. Self-serve signup
creates further demo accounts unless you run with `--no-signup`.

## 4. Tests

Four suites, no network needed. Run them from the project root.

```bash
# engine: 288 unit tests (analysis, classification, mastery, selection, paths, schema)
cd basira-engine && python3 -m pip install -r requirements.txt && python3 -m pytest && cd ..

# auth + access control: 32 checks (cookies, isolation, hashes, headers, traversal)
python3 tools/auth_check.py

# end-to-end: login → question → diagnosis → SQLite → mastery → path rebuild
python3 tools/e2e_check.py

# UI: headless Chrome against a running server (start the server first)
python3 -m basira_server --db /tmp/ui.sqlite3 --port 8150 &
PORT=8150 node tools/ui_check.mjs
```

What the checks prove:

- **`tools/auth_check.py`** — anonymous requests are refused; login sets an
  `HttpOnly; SameSite=Lax` cookie; logout kills the session; a second account
  gets `403` on the first account's attempts, map, path, progress and submit; a
  forged cookie gets `401`; passwords are stored as PBKDF2 hashes with unique
  salts; the ninth bad login is rate limited; pages carry CSP, `nosniff` and
  `DENY`; `../` traversal is refused.
- **`tools/e2e_check.py`** — a wrong answer returns a diagnosis with a
  confidence; the attempt and its error record land in SQLite; mastery moves;
  the learning path rebuilds to a new version.
- **`tools/ui_check.mjs`** — the served pages run in server mode, login works,
  the quiz renders an engine question and shows the engine's diagnosis, and the
  analysis pages render, with zero console errors.

## 5. API

All JSON. Session cookie required except where marked public.

| Method | Path | What it returns |
| --- | --- | --- |
| GET | `/api/health` | public: status, counts, demo flag |
| GET | `/api/content` | public: 8 concepts in teaching order, 7 error codes |
| POST | `/api/auth/register` | creates a demo account, sets the session cookie |
| POST | `/api/auth/login` | checks the password, sets the session cookie |
| POST | `/api/auth/logout` | deletes the session, clears the cookie |
| GET | `/api/auth/me` | the signed-in user and their student id |
| GET | `/api/students/{id}` | student, attempt count, average mastery |
| GET | `/api/students/{id}/next` | next adaptive question (`?concept=C03`) |
| POST | `/api/students/{id}/attempts` | correctness, diagnosis + confidence, mastery, feedback, next question |
| GET | `/api/students/{id}/attempts` | stored attempts with error codes |
| GET | `/api/students/{id}/map` | concept map: mastery, level, prerequisites, readiness |
| GET | `/api/students/{id}/path` | active learning path |
| POST | `/api/students/{id}/path` | rebuild the path (new version) |
| GET | `/api/students/{id}/progress` | accuracy, mastery, error profile, recent attempts |

`{id}` must be the caller's own student; anything else is `403`. The answer key
(`correct_answer`, the trap table) never leaves the server.

```bash
curl -s -c /tmp/b.jar -X POST localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@basira.example","password":"basira-demo-2026"}'

curl -s -b /tmp/b.jar localhost:8000/api/students/1/next

curl -s -b /tmp/b.jar -X POST localhost:8000/api/students/1/attempts \
  -H 'Content-Type: application/json' \
  -d '{"question_id":"Q-INT-001","answer":"10"}'
```

## 6. Security

- Passwords: PBKDF2-HMAC-SHA256, 260,000 iterations, 16-byte per-user salt.
- Sessions: 256-bit random token in SQLite, `HttpOnly; SameSite=Lax` cookie,
  `Secure` over HTTPS, 7-day expiry, deleted on logout.
- Access control: one student per account, ownership checked on every route.
- Rate limiting: 8 failed logins per IP+email per 10 minutes.
- Headers: CSP, `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`; JSON is `no-store`; 64 KB body cap.
- The browser never validates a password; the server decides.

## 7. Hosting it free

SQLite needs a disk that survives a restart, which narrows the free options.

| Host | Free tier | Sleep | Disk survives | Card |
| --- | --- | --- | --- | --- |
| **PythonAnywhere** (recommended) | 1 web app, 1 worker, 512 MiB | always on | **yes** | no |
| Render | 1 web service, 512 MB | sleeps after 15 min, ~1 min cold start | no (no disk on free) | no |
| Koyeb | 1 service, 512 MB | stays up | unclear | yes |
| Hugging Face Spaces | CPU Space | sleeps | no (ephemeral) | no |

Deploying to PythonAnywhere: upload the folder, create a manual-config web app,
point its WSGI file at `wsgi.py` (`from wsgi import application`), set
`BASIRA_DB` to a path on the disk, and map `/static` to `site/`. The free URL is
`https://<username>.pythonanywhere.com`; a free web app expires after a month
unused, so it needs a click to renew.

## 8. Layout

```
basira-python/
├── basira_server/        web layer
│   ├── app.py            WSGI routing, auth gate, static files
│   ├── auth.py           users, PBKDF2, sessions, rate limit
│   ├── service.py        engine calls and JSON shaping
│   ├── server.py         waitress runner, demo seeding
│   ├── demo_seed.py      demo accounts and their scripted history
│   └── __main__.py       CLI
├── basira-engine/        the learning engine (288 tests)
│   ├── basira_engine/    analyzer, classifier, mastery, selection, paths, db
│   ├── tests/
│   └── data/ concepts.json, concept_relations.json, questions/*.json
├── site/                 the front end (Arabic RTL) + js/api.js adapter
├── tools/                auth_check.py, e2e_check.py, ui_check.mjs
├── wsgi.py               WSGI entry point for shared hosting
├── requirements.txt      waitress
└── README.md
```

## 9. Known limits

- Demo only: no real student records, and none should be added.
- The classifier is rule based. It is right about the seeded traps and the
  three signals; it cannot read a free-form solution that takes an unusual
  route. `Analysis.signals` and the per-step checks are the hook for a model
  later.
- Content: one variable, powers the parser accepts, 48 questions — enough for a
  demo and a full path, not for a term.
- The analysis pages still draw their charts with the site's own JavaScript
  engine (their data comes from the server); only the quiz uses the Python
  engine for selection and diagnosis.
- No CSRF token: `SameSite=Lax` plus JSON-only POSTs is the demo mitigation.
- No email verification or password reset.
