# Review Queue Lens

**Review Queue Lens** is a zero-install, browser-only exploratory scorecard for software engineering leads and researchers. It helps teams compare how long code changes wait for their first human review, how much author and reviewer effort they involve, how often they are accepted by a stated fixed deadline or require rework/defect fixes, and how concentrated first-review load is across reviewers.

> **Important methodological note:** Review Queue Lens is an **exploratory descriptive scorecard**, not a causal test. Observed differences between AI-assisted and non-AI code changes — or high reviewer concentration — do **not** establish that AI assistance causes longer waits, higher effort, rework, or shared-queue spillover.

---

## Problem & Research Context

A **review queue** is the set of code changes awaiting human review. Measuring engineering delivery solely by code written or pull requests opened can miss downstream verification costs: wait times before first review, active human review effort, deadline acceptance, and later rework or defects.

Empirical studies of AI-assisted coding report varying productivity outcomes depending on the population, tooling, task setting, and outcome measure. A proposed — **not yet established** — hypothesis is *shared-queue spillover*: if AI assistance raises the volume of changes awaiting a concentrated group of human reviewers, wait times could increase even for unrelated non-AI changes in the same queue.

Review Queue Lens helps teams inspect their own review-queue logs side by side (AI-assisted vs. non-AI) with explicit valid denominators, missing-value counts, and reviewer concentration — as a practical diagnostic before or during a team pilot, not as evidence that spillover or causal uplift exists.

---

## Quickstart: Try the Synthetic Example, Then Your Own CSV

Review Queue Lens uses plain HTML, CSS, and JavaScript with **no installation, no build step, and no backend**.

### 1. Explore the built-in synthetic example
1. Open [index.html](index.html) directly in any modern browser (double-click or `File -> Open`), or optionally serve the folder locally (e.g., `python -m http.server 8000`).
2. On startup, the app opens directly into the interactive dashboard populated with a clearly labelled **synthetic example dataset** (36 fabricated code changes over 2 weeks, matching [examples/synthetic-review-queue.csv](examples/synthetic-review-queue.csv), with a synthetic deadline rule of acceptance within 5 business days).
3. Interact with the visuals to inspect messy, realistic queue logs:
   - **Distribution & Effort Explorer:** Switch between First-Review Wait, Author Effort, Reviewer Effort (Box + IQR + individual change dots on honest zero-origin scales), and Author vs. Review Effort scatter (with a geometric 1:1 parity reference); hover or click any plotted change to open the docked Change Inspector with effort split and exact timestamps.
   - **Shared-Queue Reviewer Load & Queue Timeline:** Inspect the 0–100% Top-K concentration arc gauge and click any reviewer bar to cross-filter the dashboard. Switch the Queue Timeline between **Wait Over Time (UTC)** (chronological wait scatter with AI & Non-AI median reference lines) and **Daily Intake (count)** (click any day bar to filter to that UTC date).
   - **Explicit exclusions:** **4 unreviewed changes** and **1 intentionally reversed timestamp (`CHG-1028`)** are excluded from wait medians, distribution plots, and reviewer concentration (never plotted or counted as 0); **2 unknown AI labels** are separated from the AI vs. Non-AI split while remaining visible in the shared-queue view, timeline, and table.

### 2. Upload your own team CSV
1. Click **Data & Guide** (or **Download Example CSV** in the synthetic demo strip) to grab a ready-made column template.
2. Export a recent 2–4 week window of code changes from your VCS/review tracker into a local UTF-8 CSV matching the schema below:
   - Exclude automated bot accounts from `reviewer_id` and `first_review_at` so human review waits are not masked by bot comments.
   - Apply one consistent fixed deadline rule for `accepted_by_deadline` and one consistent follow-up window for `rework_or_defect` across both AI-assisted and non-AI rows.
   - Leave unknown fields blank or `NA` rather than filling in `0` or `false`.
3. Click **Upload CSV** in the top bar or drag and drop your `.csv` file anywhere onto the browser window. Data is parsed strictly in browser memory.
4. Click **Reset** at any time to clear your uploaded data and return to the synthetic example.

### 3. How to interpret the scorecard
- **Read medians alongside denominators (`n`), IQR, and missing counts:** Large missing counts or small `n` can swing medians and rates sharply.
- **Check unreviewed counts alongside wait times:** Low wait medians paired with a large unreviewed backlog can reflect right-censoring rather than a fast queue.
- **Compare within-group vs. shared-queue concentration:** The scorecard card shows Top-K concentration *within* AI-assisted reviews and *within* non-AI reviews separately; the Shared-Queue section shows whether both streams converge on the same busiest human reviewers.

### 4. Practical next steps
If the exploratory scorecard flags long waits, high reviewer concentration, or elevated rework:
- Use the findings to guide team discussion (e.g., broadening reviewer rotation, adjusting change size, or instrumenting missing fields) — **not** to judge individual engineers.
- If you want to test whether AI tooling actually changes wait times, effort, or quality in your setting, run a small pre-registered pilot that assigns comparable tasks (or reviewer groups) at random, records actual tool use alongside assignment, and tracks wait, effort, acceptance, and rework over a fixed window.

---

## CSV Schema

Each row represents one code change. A valid CSV must include all 9 required columns and **at least one data row** (header-only files are rejected). Column headers are matched case-insensitively; extra columns are ignored with a notice.

| Column | Required | Type / Accepted Values | Missing & Validation Rules |
| :--- | :---: | :--- | :--- |
| `change_id` | Yes | Unique string (e.g., `CHG-1001`, `PR-42`) | Blank, missing-token, or duplicate IDs are **rejected**. |
| `ai_assisted` | Yes | True: `true`, `yes`, `y`, `1`, `ai`, `ai-assisted`, `ai_assisted`<br>False: `false`, `no`, `n`, `0`, `non-ai`, `non_ai`, `no-ai`, `no_ai`, `human` | Case-insensitive. Unknowns are treated as **missing** (excluded from the AI vs. Non-AI split, retained in shared-queue & table). Unrecognized values are **rejected**. |
| `created_at` | Yes | ISO 8601 timestamp (e.g., `2026-03-02T09:15:00Z`, `2026-03-02T11:15:00+02:00`, or `2026-03-02 09:15:00`) | Explicit timezone offsets (`Z`, `±HH:MM`, `±HHMM`) are converted to UTC; **timezone-less timestamps default to UTC (`Z`)**. Unknowns treated as **missing**. Malformed formats or non-existent calendar dates (e.g., `2026-02-30`) are **rejected**. |
| `first_review_at` | Yes | ISO 8601 timestamp (same timezone rules as `created_at`) | Blank/unknown = **unreviewed** (excluded from wait median and reviewer concentration, **never** counted as `0`). If `first_review_at < created_at`, the row is **flagged** and excluded from wait-time and reviewer-concentration denominators. |
| `reviewer_id` | Yes | String identifier (e.g., `rev-alex`) | Blank/unknown = **missing**. Preassigned reviewers on unreviewed rows remain visible in the table and reviewer filter, but are **excluded** from first-review concentration until `first_review_at` is recorded. |
| `author_effort_minutes` | Yes | Non-negative number (minutes) | Blank/unknown = **missing** (never `0`). Negative or non-numeric values are **rejected**. |
| `review_effort_minutes` | Yes | Non-negative number (minutes) | Blank/unknown = **missing** (never `0`). Negative or non-numeric values are **rejected**. |
| `accepted_by_deadline` | Yes | `true`/`false`, `yes`/`no`, `y`/`n`, `1`/`0` (case-insensitive) | Acceptance by your team's stated fixed deadline. Blank/unknown = **missing**. Unrecognized values are **rejected**. |
| `rework_or_defect` | Yes | `true`/`false`, `yes`/`no`, `y`/`n`, `1`/`0` (case-insensitive) | Whether rework or a defect occurred in your fixed follow-up window. Blank/unknown = **missing**. Unrecognized values are **rejected**. |

### Missing-Value & Malformed-Input Rules

- **Recognized missing tokens** (case-insensitive, stored as `null`, never `0` or `false`):
  `""` (blank), `NA`, `N/A`, `null`, `none`, `unknown`, `unk`, `?`, `-`, `missing`.
- **Malformed CSV rejection:** Empty files, header-only files (0 data rows), unclosed quotes, unexpected characters after a closing quote (e.g., `"CHG-1"extra,...`), missing/empty/duplicate headers, wrong column counts, invalid types, negative effort minutes, invalid calendar dates, or duplicate `change_id` values are rejected with line- and column-specific error messages while keeping the previously loaded dataset intact.

---

## Metrics & Inclusion Rules

Every metric is shown side by side for **AI-assisted** and **Non-AI** changes with its **valid denominator (`n`)** and **missing/excluded count**:

- **Median First-Review Wait (`hours` & `minutes`):** Median of `first_review_at - created_at` across changes with both timestamps present and `first_review_at >= created_at` (plus IQR Q1–Q3 when `n >= 2`). Unreviewed rows, missing `created_at` rows, and flagged wrong-order rows are excluded and itemized — never counted as 0 wait.
- **Median Author Effort (`minutes`):** Median of non-missing `author_effort_minutes` (plus IQR when `n >= 2`).
- **Median Reviewer Effort (`minutes`):** Median of non-missing `review_effort_minutes` (plus IQR when `n >= 2`).
- **Accepted by Fixed Deadline (`%` and `k / n`):** Share of rows with `accepted_by_deadline == true` among rows with a non-missing deadline outcome.
- **Rework / Defect Rate (`%` and `k / n`):** Share of rows with `rework_or_defect == true` among rows with a non-missing rework/defect outcome.
- **Reviewer Concentration (`%`):**
  - **Strict inclusion rule:** A row enters the denominator **only if** it has a recorded `first_review_at`, valid timestamp order (not flagged as `first_review_at < created_at`), and a recorded `reviewer_id`. Unreviewed changes (including rows with a preassigned `reviewer_id`), flagged wrong-order rows, and reviewed rows missing a `reviewer_id` are excluded and itemized.
  - **Within-Group vs. Shared-Queue:** The side-by-side scorecard card computes Top-K share *within each group separately* (AI-assisted and Non-AI may have different busiest reviewers). The Shared-Queue section computes Top-1, Top-K (configurable K = 1, 2, or 3), and Top-20% concentration across *all* filtered valid first reviews combined, with a stacked per-reviewer breakdown by AI label.

---

## Privacy

- **100% client-side:** Uploaded CSV files are read via the browser `FileReader` API and processed strictly in memory.
- **Zero network transmission:** The app makes no API calls, sends no telemetry, and loads no external scripts, stylesheets, images, or fonts. A `<meta http-equiv="Content-Security-Policy">` header in [index.html](index.html) enforces `default-src 'none'; connect-src 'none'`.

---

## Limitations

1. **No causal inference:** Observational queue summaries cannot isolate tool effects from task selection, task complexity, developer experience, review policy changes, or reviewer availability. Testing causal hypotheses (including shared-queue spillover) requires a controlled design such as a randomized pilot with pre-registered outcomes.
2. **Right-censoring of unreviewed changes:** Excluding unreviewed items prevents zero-wait distortion, but medians computed only on reviewed items can understate wait times if recent or stalled changes are still awaiting review. Always read wait medians alongside the unreviewed count.
3. **Small samples & Top-K saturation:** The scorecard displays point medians/rates and IQR without confidence or uncertainty intervals. Small denominators produce noisy estimates, and Top-K reviewer concentration saturates at `100%` whenever active reviewers `<= K`.
4. **Within-group vs. shared-queue concentration:** High within-group concentration does not automatically mean AI and non-AI changes compete for the exact same reviewers; inspect the shared-queue stacked chart to see actual reviewer overlap.
5. **External deadline & follow-up window assumptions:** The app treats `accepted_by_deadline` and `rework_or_defect` as reported in your CSV and cannot verify that both AI-assisted and non-AI changes were evaluated under the same deadline or follow-up window.
6. **Automated review bots:** If automated bots or CI accounts appear in `reviewer_id` or generate `first_review_at`, they will be counted as reviewers unless removed before export.
7. **Elapsed wait vs. working hours:** Wait time is calendar elapsed time (`first_review_at - created_at`), so nights, weekends, and time-zone handoffs are included. Timezone-less timestamps are parsed as UTC; mixing unlabelled local times from different zones will skew wait calculations.
8. **Self-reported or incomplete labels:** Non-random missingness in `ai_assisted`, effort minutes, or rework outcomes can bias descriptive summaries.
9. **Team learning, not individual surveillance:** Reviewer-concentration views are designed to highlight bottlenecks and balance review load, not to rank or police individual engineers.

---

## Automated Test Coverage

Automated tests use Node.js's built-in test runner (`node:test`, Node.js v18+):

```bash
node --test tests/review-queue.test.js
```

**What is covered by automated unit tests:**
- [src/parser.js](src/parser.js): RFC 4180 CSV tokenization (BOM, CRLF, quoted fields, trailing characters after closing quotes, unclosed quotes), header validation (missing, empty, duplicate, and prototype-named extra columns), header-only rejection, accepted AI/boolean aliases, all 10 missing tokens, timezone offset conversion and UTC default, invalid calendar dates, wrong-order timestamp flagging, and duplicate/blank `change_id` rejection.
- [src/metrics.js](src/metrics.js): Wait-time, author-effort, and reviewer-effort medians and IQR quartiles (`q1`, `q3`), acceptance and rework rates, valid denominators and itemized exclusion counts, strict valid-first-review concentration rules (excluding preassigned unreviewed rows, invalid-order rows, and missing-reviewer rows), prototype-named reviewer IDs (`toString`, `constructor`, `valueOf`, `__proto__`), Top-1/Top-K/Top-20% concentration and Top-K saturation (`uniqueReviewers < topK`), within-group vs. shared-queue concentration, empty/all-missing datasets, and all record filters including `onlyFlagged` and collision-free `reviewerFilter` modes (`all`, `missing`, `exact`).
- [src/charts.js](src/charts.js): Zero-origin axis scaling (`computeNiceAxis`), Box + Dot-Strip distribution preparation & SVG rendering (verifying unreviewed, invalid-order, and missing values are never plotted at 0), Author vs. Review scatter preparation & SVG rendering, chronological Wait Over Time series with group median reference lines, UTC daily intake timeline aggregation & missing-`created_at` exclusions, 0–100% concentration arc gauge, Shared-Queue concentration SVG rendering, empty-state handling, and strict XML/HTML escaping of special/XSS-like CSV strings.
- [src/sample-data.js](src/sample-data.js) & [examples/synthetic-review-queue.csv](examples/synthetic-review-queue.csv): Byte-for-byte parity and expected parsed structure.

**What is NOT covered by automated tests:**
- [src/app.js](src/app.js) and [index.html](index.html) DOM event wiring, file upload/drag-and-drop flows, interactive hover/click state transitions, keyboard navigation, and live browser CSS/SVG layout rendering are **not** covered by automated browser tests (only syntax-checked with `node --check` and code-reviewed). Manual verification in a browser is recommended after UI changes.

---

## Project Structure

```text
review-queue/
├── index.html                          # Interactive browser dashboard (with zero-network CSP)
├── styles.css                          # Accessible, responsive stylesheet with reduced-motion support
├── src/
│   ├── parser.js                       # RFC 4180 CSV parser, schema validator & timestamp checks
│   ├── metrics.js                      # Medians, IQR, rates, denominators, concentration & filters
│   ├── charts.js                       # Pure, dependency-free SVG chart builders & zero-origin scales
│   ├── sample-data.js                  # Embedded synthetic dataset (matches examples CSV)
│   └── app.js                          # Interactive browser UI controller
├── examples/
│   └── synthetic-review-queue.csv      # Synthetic example CSV (36 rows)
├── tests/
│   └── review-queue.test.js            # Automated unit tests (Node built-in test runner)
├── LICENSE                             # MIT License
└── README.md                           # Documentation
```

---

## License

Released under the [MIT License](LICENSE).
