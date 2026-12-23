# Review Queue Lens

**Review Queue Lens** is a zero-install, browser-only exploratory scorecard for software engineering leads and researchers. It helps teams compare how long code changes wait for their first human review, how much author and reviewer effort they involve, how often they are accepted by a stated fixed deadline or require rework/defect fixes, and how concentrated first-review load is across reviewers.

> **Important methodological note:** Review Queue Lens is an **exploratory descriptive scorecard**, not a causal test. Observed differences between AI-assisted and non-AI code changes — or high reviewer concentration — do **not** establish that AI assistance causes longer waits, higher effort, rework, or shared-queue spillover.

---

## Problem & Research Context

A **review queue** is the set of code changes awaiting human review. Measuring engineering delivery solely by code written or pull requests opened can miss downstream verification costs: wait times before first review, active human review effort, deadline acceptance, and later rework or defects.

This project accompanies the research brief **“The AI Coding Productivity Measurement Gap”**. Empirical studies of AI-assisted coding report varying productivity outcomes depending on the population, tooling, task setting, and outcome measure. A proposed — **not yet established** — hypothesis is *shared-queue spillover*: faster AI-assisted authoring could increase the volume of changes awaiting concentrated human reviewer capacity, delaying even unrelated non-AI changes in the same queue.

Review Queue Lens helps teams inspect their own review-queue logs side by side (AI-assisted vs. non-AI) with a **fixed-horizon 24-hour waiting rate**, **pending backlog age snapshot**, completed-review wait medians, explicit valid denominators, missing-value counts, and reviewer concentration — as an exploratory diagnostic, **never** as proof that spillover or causal uplift exists.

---

## 60-Second Judging & Demo Walkthrough

1. **Open the synthetic workbench (0–10s):** Open [index.html](index.html) directly in a browser (no install, no backend). Note the **Synthetic Demo** badge, the fixed synthetic UTC cutoff (`2026-03-13T18:00Z`), and the always-visible **Non-Causal Exploratory Scorecard** guardrail.
2. **Compare Median Wait vs. Still Waiting at 24 Hours (10–25s):** Look at the featured **Still Waiting at 24 Hours** tile alongside **Median First-Review Wait**. Explain why both are needed: completed-review medians exclude open items (right-censoring), whereas the 24h fixed-horizon rate evaluates every intake-cohort change created at least 24h before the UTC cutoff (counting unreviewed and >24h-delayed items in the numerator while excluding <24h recent items).
3. **Inspect Pending Backlog & Shared-Queue Concentration (25–45s):** Scroll to **Pending Backlog as of UTC Cutoff** (open queue count and age buckets) and **Shared-Queue Reviewer Load** (0–100% Top-K arc gauge + stacked AI/Non-AI bars). Click a reviewer bar (e.g., `rev-alex`) to cross-filter the queue — notice the amber callout showing that the 24h metric and Pending Backlog intentionally remain anchored to the **intake cohort** so status/reviewer filters cannot artificially hide unreviewed items.
4. **State the censoring & causal limits, then reset (45–60s):** Highlight the flagged wrong-order row (`CHG-1028`) and the non-causal warning: synthetic numbers are illustrative only and observational queue summaries cannot prove AI causes delays. Click **Clear all** or **Reset** to return cleanly to the initial synthetic snapshot.

---

## Quickstart: Try the Synthetic Example, Then Your Own CSV

Review Queue Lens uses plain HTML, CSS, and JavaScript with **no installation, no build step, and no backend**.

### 1. Explore the built-in synthetic example
1. Open [index.html](index.html) directly in any modern browser (double-click or `File -> Open`), or optionally serve the folder locally (e.g., `python -m http.server 8000`).
2. On startup, the app opens directly into the interactive dashboard populated with a clearly labelled **synthetic example dataset** (36 fabricated code changes over 2 weeks, matching [examples/synthetic-review-queue.csv](examples/synthetic-review-queue.csv), with a fixed synthetic observation cutoff of `2026-03-13T18:00Z` and synthetic deadline rule of acceptance within 5 business days).
3. Interact with the visuals to inspect messy, realistic queue logs:
   - **Still Waiting at 24 Hours & Pending Backlog:** Compare the fixed-horizon 24h rate (AI-assisted, Non-AI, and Overall intake cohort) against the open backlog age distribution (`< 6h`, `6–24h`, `24–72h`, `≥ 72h`).
   - **Distribution & Effort Explorer:** Switch between First-Review Wait, Author Effort, Reviewer Effort (Box + IQR + individual change dots on honest zero-origin scales), and Author vs. Review Effort scatter (with a geometric 1:1 parity reference); hover or click any plotted change to open the docked Change Inspector with effort split and exact timestamps.
   - **Shared-Queue Reviewer Load & Queue Timeline:** Inspect the 0–100% Top-K concentration arc gauge and click any reviewer bar to cross-filter the dashboard. Switch the Queue Timeline between **Wait Over Time (UTC)** (chronological wait scatter with AI & Non-AI median reference lines) and **Daily Intake (count)** (click any day bar to filter to that UTC date).
   - **Explicit exclusions:** **4 unreviewed changes** and **1 intentionally reversed timestamp (`CHG-1028`)** are excluded from completed-review wait medians and reviewer concentration (never plotted or counted as 0); **2 recent unreviewed changes (`CHG-1035`, `CHG-1036`)** have `< 24h` follow-up before the synthetic cutoff and are excluded from the 24h denominator while remaining visible in Pending Backlog; **2 unknown AI labels** are included in Overall 24h, charts, and table while excluded from the AI vs. Non-AI comparison.

### 2. Upload your own team CSV
1. Click **Data & Guide** (or **Download Example CSV** in the synthetic demo strip) to grab a ready-made column template.
2. Export a recent 2–4 week window of code changes from your VCS/review tracker into a local UTF-8 CSV matching the schema below (defensible client-side limits: **5 MiB** and **25,000 rows**):
   - Exclude automated bot accounts from `reviewer_id` and `first_review_at` so human review waits are not masked by bot comments.
   - Apply one consistent fixed deadline rule for `accepted_by_deadline` and one consistent follow-up window for `rework_or_defect` across both AI-assisted and non-AI rows.
   - Leave unknown fields blank or `NA` rather than filling in `0` or `false`.
3. Click **Upload CSV** in the top bar or drag and drop your `.csv` file anywhere onto the browser window. Data is parsed strictly in browser memory.
4. **Confirm your real UTC export cutoff:** For uploaded CSVs, Review Queue Lens does **not** guess the observation cutoff from the last review timestamp. Enter the true UTC timestamp when your CSV was exported in the **Observation Cutoff (UTC)** bar and click **Confirm UTC Cutoff** to unlock the 24h metric and Pending Backlog.
5. Click **Reset** at any time to cancel any pending read, clear your uploaded data, and return to the synthetic example.

### 3. How to interpret the scorecard
- **Read medians alongside denominators (`n`), IQR, and missing counts:** Large missing counts or small `n` can swing medians and rates sharply.
- **Pair Still Waiting at 24 Hours with completed-review medians and Pending Backlog:** Completed-review medians only reflect reviewed items; the 24h fixed-horizon rate handles right-censoring cleanly by fixing an eligible follow-up cohort, while Pending Backlog shows the current open queue age distribution.
- **Compare within-group vs. shared-queue concentration:** The scorecard tile shows Top-K concentration *within* AI-assisted reviews and *within* non-AI reviews separately; the Shared-Queue section shows whether both streams converge on the same busiest human reviewers.

### 4. Proposed Next Controlled Pilot (Testing the Hypothesis Rigorously)
Because Review Queue Lens is an **observatory scorecard** and cannot establish causation, testing whether AI-assisted authoring creates shared-queue review spillovers requires a controlled pilot rather than observational logs alone:
- **Randomized comparable reviewer groups (cluster/stepped-wedge or immediate vs. delayed access):** Randomly assign comparable teams or reviewer pools (with baseline reviewer concentration measured *before* assignment) to immediate vs. delayed AI-tool access, rather than relying on developer self-selection.
- **Standardized observation windows & fixed horizons:** Pre-register a fixed observation window, an explicit UTC export cutoff, a fixed-horizon waiting rate (such as Still Waiting at 24 Hours), a fixed acceptance deadline, and a fixed post-review rework/defect follow-up window applied identically across arms.
- **Baseline & intention-to-treat measures:** Capture pre-rollout baseline wait times, review effort, acceptance, rework, and reviewer concentration; record refusals, crossovers, and actual tool usage alongside assigned arm; analyze by assigned condition first and report uncertainty and cross-group reviews.
- **No fabricated findings:** This pilot design is a proposed test — not an observed result. Finding faster accepted work without meaningful increases in review effort, non-AI wait times, or rework would weaken the spillover hypothesis in that setting.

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

- **Still Waiting at 24 Hours (`%` and `waiting / eligible`, Intake Cohort):**
  - Evaluated against an explicit **UTC observation cutoff** (`2026-03-13T18:00Z` for the synthetic example; user-confirmed for uploaded CSVs).
  - **Eligible denominator:** Intake-cohort changes with a valid `created_at` at least 24 elapsed hours before the UTC cutoff. Excludes missing `created_at`, flagged invalid timestamp order, changes created after cutoff, and recent changes with `< 24h` follow-up (each itemized).
  - **Numerator:** Eligible changes with no first human review by `created_at + 24h` (missing review, review strictly after `created_at + 24h`, or review occurring after cutoff and thus not yet observed at cutoff). Exactly 24h counts as reviewed by the deadline.
  - **Intake cohort isolation:** Uses date, search, and flagged-row filters, intentionally ignoring `reviewStatus` and `reviewer` filters that would artificially strip out unreviewed changes. Unknown AI labels are included in the Overall rate and excluded from the AI vs. Non-AI comparison.
- **Pending Backlog as of UTC Cutoff (`count` & age buckets):** Open intake-cohort changes created on or before the UTC cutoff with no review observed by cutoff, grouped into `< 6h`, `6–24h`, `24–72h`, and `≥ 72h` age buckets (distinct from both the 24h rate and completed-review medians).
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

### 1. Unit Tests (Node.js built-in test runner, Node.js v18+)

```bash
node --test tests/review-queue.test.js
```

Covers **28 unit tests** across:
- [src/parser.js](src/parser.js): RFC 4180 CSV tokenization (BOM, CRLF, quoted fields, trailing characters after closing quotes, unclosed quotes), header validation (missing, empty, duplicate, and prototype-named extra columns), header-only rejection, 25,000-row limit enforcement, accepted AI/boolean aliases, all 10 missing tokens, timezone offset conversion and UTC default, invalid calendar dates, wrong-order timestamp flagging, and duplicate/blank `change_id` rejection.
- [src/metrics.js](src/metrics.js): Fixed-horizon **Still Waiting at 24 Hours** (canonical 3-change example `25h/25h/11h -> 1/2 = 50%`, exact 24h boundary, late/unreviewed/after-cutoff reviews, missing/invalid/future timestamps, unknown AI labels, null cutoff, zero eligible denominator), **Pending Backlog** age buckets, intake-cohort isolation (`filterIntakeCohort`), wait/author/reviewer medians and IQR quartiles, acceptance and rework rates, strict valid-first-review concentration rules, prototype-named reviewer IDs, Top-K saturation, and collision-free `reviewerFilter`.
- [src/charts.js](src/charts.js): Zero-origin axis scaling, Box + Dot-Strip distributions, Author vs. Review scatter, chronological Wait Over Time series, UTC daily intake timeline, Pending Backlog age SVG, 0–100% concentration arc gauge, SVG point capping for large datasets, empty states, and strict XML/HTML escaping.
- [src/sample-data.js](src/sample-data.js) & [examples/synthetic-review-queue.csv](examples/synthetic-review-queue.csv): Byte-for-byte parity and expected parsed structure.

### 2. Browser End-to-End Tests (Playwright + Python `unittest`, dev-only)

```bash
python -m unittest tests/e2e_browser_test.py -v
```

Covers **8 Chromium browser E2E tests**:
1. Initial synthetic dashboard load, non-causal warning, fixed UTC cutoff, 24h tile, pending backlog chart, zero console/page errors, and zero network calls after initial static load.
2. Custom CSV upload requiring explicit UTC cutoff confirmation (no silent inference from last review), 24h calculation (`1/2 = 50.0%`), and reset back to synthetic.
3. Malformed CSV rejection preserving the prior valid dataset.
4. Table pagination, intake-cohort isolation under review-status filters, reviewer bar cross-filtering, and Clear all.
5. Repeated CSV upload / async `FileReader` race-condition protection (slow stale upload cannot overwrite a newer upload).
6. Narrow mobile viewport (`375x812`) with zero horizontal overflow, plus keyboard accessibility (`Tab`/`Enter`/`Escape` drawers and labeled UTC cutoff control).
7. Direct `file://` protocol load under the strict zero-network Content Security Policy.
8. Above-the-fold layout regression checks at `1440x960` desktop (`< 400px`) and `390x844` mobile (`< 500px`) with zero horizontal overflow.

### 3. CI & Free Static Hosting (GitHub Actions & GitHub Pages — ₹0)

- **CI workflow:** [.github/workflows/ci.yml](.github/workflows/ci.yml) runs JS syntax checks, all Node unit tests, and the Playwright Chromium E2E suite on push and pull requests.
- **Zero-cost GitHub Pages deployment:** [.github/workflows/pages.yml](.github/workflows/pages.yml) publishes the static files (`index.html`, `styles.css`, `src/`, `examples/`, `LICENSE`, `README.md`) with **no build step, no backend, no API keys, and ₹0 hosting cost**.
  - To enable on GitHub: open **Settings → Pages**, set **Source** to **GitHub Actions**, and push to `main` (or trigger the **Deploy Static Site to GitHub Pages** workflow manually). All uploaded CSVs remain strictly in each visitor's browser.

---

## Project Structure

```text
review-queue/
├── .github/workflows/
│   ├── ci.yml                          # Free GitHub Actions CI (Node unit + Playwright E2E)
│   └── pages.yml                       # Free build-free GitHub Pages static deployment
├── index.html                          # Interactive browser dashboard (with zero-network CSP)
├── styles.css                          # Accessible dark observability stylesheet + reduced motion
├── src/
│   ├── parser.js                       # RFC 4180 CSV parser, validation, 5 MiB / 25k row limits
│   ├── metrics.js                      # 24h fixed-horizon, pending backlog, medians, concentration & filters
│   ├── charts.js                       # Pure SVG chart builders, zero-origin scales & point capping
│   ├── sample-data.js                  # Embedded synthetic dataset & fixed UTC cutoff metadata
│   └── app.js                          # Interactive controller, FileReader race guard, debounce & pagination
├── examples/
│   └── synthetic-review-queue.csv      # Synthetic example CSV (36 rows)
├── tests/
│   ├── review-queue.test.js            # 28 automated Node.js unit tests
│   └── e2e_browser_test.py             # 7 automated Playwright Chromium E2E tests
├── LICENSE                             # MIT License
└── README.md                           # Documentation, 60s demo guide & pilot design
```

---

## License

Released under the [MIT License](LICENSE).
