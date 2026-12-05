# بصيرة | BASIRA — From Mistakes to Understanding

A smart learning platform for Egyptian secondary-school students. It does not stop at "right or wrong". It asks **why the student got it wrong** and which earlier concept is missing, then builds a personal learning path.

The maths covered: arithmetic, decimals, fractions, percentages and ratios, powers and roots, algebra and simplifying, linear equations, geometry (perimeter, area, angles), basic statistics and word problems, written for any grade. 17 connected concepts, 103 questions across three age bands (primary, preparatory, secondary) and four difficulty levels.

## Run it

No build step, no server, no install.

1. Unzip.
2. Double-click `index.html` (works from `file://` in Chrome, Edge, Firefox, Safari).

Or serve the folder: `python3 -m http.server 8000` then open http://localhost:8000.

**Publish:** the folder is already a static site.
- GitHub Pages: push the folder to a repo, then Settings → Pages → deploy from branch `main`, folder `/ (root)`. A `.nojekyll` file is included.
- Netlify: drag the folder into https://app.netlify.com/drop (publish directory = root, no build command).

**Quick tour:** open `auth.html`, create an account (stored only in your browser), take the placement test, then visit *Error analysis*, *Concept map*, *Learning path* and *Progress*. On an empty dashboard, "Try with demo data" fills three generated sessions so you can see every page populated (clearly marked as demo, not a real student).

## What it does

| Page | File | What it shows |
|---|---|---|
| About | `index.html` | The idea, the problem, the student journey |
| Sign up / in | `auth.html` | Accounts in `localStorage` only |
| Dashboard | `dashboard.html` | Overall mastery, next step, per-concept mastery |
| Quiz | `quiz.html` | Placement test (16 q), adaptive test (10 q), single-concept practice (6 q), instant feedback with error type |
| Error analysis | `errors.html` | Errors by type, by concept, full mistake log with filter |
| Concept map | `map.html` | Interactive SVG graph of concepts and prerequisites |
| Learning path | `path.html` | Ordered steps, prerequisites first, with a reminder and example |
| Progress | `progress.html` | Score per attempt, error frequency, before/after per concept, attempt history |

## How it works

All logic is plain JavaScript in `js/engine.js` (pure functions, easy to test).

1. **Error classification (rule based).** Five categories: arithmetic slip, wrong law/formula, order of operations, concept misunderstanding, wrong solution step. Every wrong option in a multiple-choice question is written to model *one* specific mistake (for example `8 + 4 × 3 = 36` is an order-of-operations error), so the chosen option names the error. For typed answers the engine checks a table of known traps, then numeric rules: a sign flip is a step error, a near miss is an arithmetic slip, anything else is a concept error.
2. **Mastery.** Per concept, a recency-weighted accuracy (newer answers count more, light prior toward 50%). A concept is *mastered* at ≥ 70% with at least 2 answers, *needs review* below 70%, *needs more testing* with one good answer, and *untested* with none.
3. **Concept graph with prerequisites.** `data/concepts.json` lists each concept and its prerequisites (for example linear equations depend on algebraic expressions and fractions).
4. **Gap analysis.** For every weak concept, the engine looks at all its prerequisites. A weak prerequisite is a *likely cause*. A prerequisite with little evidence is *to be tested*. The system does not assume the cause; it adds a diagnostic step first.
5. **Learning path.** Weak concepts plus every non-mastered prerequisite beneath them, sorted by graph depth (foundations first), weakest first inside a layer. Each step is either *review and practice* or a *diagnostic test*.
6. **Adaptive practice.** Questions are scored by concept weakness, difficulty near the student's level, and whether the student already answered them correctly (skipped) or wrongly (retested).
7. **Progress.** Attempts are stored per account. The progress page compares the first and latest session for each concept.

## How it was built

- HTML, CSS and vanilla JavaScript. No framework, no dependency, no build.
- Content lives in JSON: `data/concepts.json`, `data/questions.json`, `data/error_types.json`.
- `data/data.js` is the same content as a script, so the site also works from `file://` (browsers block `fetch()` of local JSON). Regenerate it with `python3 tools/build_data.py`, which is the source of truth for the content.
- The Cairo font is bundled in `assets/fonts` (no CDN, works offline). The interface is RTL (`dir="rtl"`, `lang="ar"`), with fractions and powers drawn in CSS.
- The graph is generated SVG: layers by prerequisite depth, curved arrows, hover to highlight a concept's ancestors and dependents, click or Enter for details.
- Accessible by keyboard, visible focus, `prefers-reduced-motion`, responsive down to phone width.
- Tested in headless Chrome: every page loaded with seeded data, a full 16-question placement test driven through the UI, link check, console checked for errors (none).

```
index.html auth.html dashboard.html quiz.html errors.html map.html path.html progress.html
css/   style.css fonts.css
js/    store.js engine.js ui.js graph.js pages/*.js
data/  concepts.json questions.json error_types.json data.js
tools/ build_data.py
assets/ fonts/ favicon.svg
```

## What is creative

- **The concept map is a hypothesis tester, not a label.** A struggle with equations does not automatically blame fractions. The map marks a weak prerequisite as a likely cause (dashed orange arrow) and marks a thinly tested one as *needs an extra test*; the path then starts with a diagnostic question.
- Error *type* matters more than the score: each type has a different cure.
- Distractors double as the classifier, so classification is explainable and needs no model.
- Honest by design: no claim of improvement before a real trial. The progress page says it only compares a student with themselves.

## Challenges

- **Arabic RTL with mathematics.** Equations are left-to-right inside right-to-left sentences. Math runs are isolated (`bdi`/`dir="ltr"`) and fractions are built in CSS, otherwise `x + 1` and its fraction bars come out mirrored.
- **Local JSON and `file://`.** `fetch()` fails on `file://`, so content ships both as JSON and as a generated script.
- **Classifying without a model.** Typed answers carry less information than choices. The trap table plus numeric rules cover common cases, but unknown wrong answers fall back to "concept misunderstanding" and can be wrong.
- **Mastery from few answers.** A handful of questions is noisy, so one correct answer is only "needs more testing", never "mastered".

## Limits and honest notes

- Python/Streamlit/SQLite in the original plan were replaced by a browser-only version so it can be opened and hosted anywhere. The structure (modules, JSON data, rule-based engine) maps directly to the planned Python modules and can be ported.
- Accounts and data live in the browser only. The password hash is a simple demo hash, not secure; a real version needs a server.
- Only solution answers are analysed, not written steps, images or handwriting.
- Questions were written for this prototype and should be reviewed against the official curriculum and tried with real students before any claim of accuracy.

---

# القسم العربي

**بصيرة: من الخطأ إلى الفهم.** منصة تعليمية ذكية لطلاب الثانوي. بدل ما تقول للطالب «غلط» بس، بتحلل **ليه غلط** وأنهي مفهوم قبله ناقصه، وتبني له مسار تعلم شخصي. الموضوعات: أساسيات الجبر المدرسي (ترتيب العمليات، الكسور، الكسور الجبرية، المعادلات الخطية، الأسس)، لكل المراحل.

**التشغيل:** فك الضغط وافتح `index.html` بالضغط المزدوج. مفيش تثبيت ولا سيرفر. للنشر: ارفع المجلد على GitHub Pages أو اسحبه على Netlify Drop.

**إزاي بتشتغل:**
1. الطالب يعمل حساب (محفوظ في المتصفح فقط) ويحل اختبار تحديد المستوى.
2. كل خطأ يتصنف بقواعد واضحة: خطأ حسابي، خطأ في القانون، خطأ في ترتيب العمليات، سوء فهم للمفهوم، خطأ في خطوات الحل.
3. خريطة الفهم (رسم SVG تفاعلي) تعرض المفاهيم وعلاقاتها: أخضر متقن، برتقالي يحتاج مراجعة، أزرق يحتاج اختبارًا إضافيًا.
4. النظام ما يفترضش السبب: لو ضعف المعادلات ممكن يكون سببه الكسور، فبيختبر الاحتمال ده الأول.
5. مسار التعلم يرتب المراجعة: الأساسيات الأول وبعدين الأصعب، وصفحة التقدم تقارن نتايجك بين المحاولات.

**ملحوظة:** التحليل مبني على قواعد وليس نموذج ذكاء اصطناعي، ولا ندّعي تحسنًا فعليًا قبل تجربة حقيقية مع طلاب.
