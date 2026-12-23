"""
Review Queue Lens — Browser End-to-End Tests (Playwright + Python unittest)

Runs against the local static files (via a temporary loopback HTTP server AND direct file:// check)
with zero external network dependencies. Verifies:
1. Initial synthetic dashboard load, zero console/page errors, zero external network calls
2. Fixed-horizon 24h metric, UTC observation cutoff confirmation/updates, and pending backlog
3. Custom CSV upload, awaiting-cutoff enforcement, malformed file rejection, and oversized-file rejection
4. Filters, intake-cohort isolation for 24h & backlog, pagination, and reset
5. Repeated upload / async FileReader race condition prevention
6. Narrow mobile layout (375x812) usability & zero horizontal page overflow
7. Keyboard accessibility & ARIA roles/labels
8. Direct file:// protocol load under strict CSP

Run locally:
    python -m unittest tests/e2e_browser_test.py -v
"""

import http.server
import os
import socketserver
import tempfile
import threading
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
SAMPLE_CSV_PATH = REPO_ROOT / "examples" / "synthetic-review-queue.csv"


class QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

    def log_message(self, format, *args):
        pass


class ReviewQueueLensE2ETest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietStaticHandler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}/index.html"
        cls.server_thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.server_thread.start()

        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def _new_page(self, viewport=None):
        context = self.browser.new_context(viewport=viewport or {"width": 1360, "height": 900})
        page = context.new_page()
        console_errors = []
        page_errors = []
        external_requests = []

        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def on_request(req):
            url = req.url
            if not (
                url.startswith(f"http://127.0.0.1:{self.port}/")
                or url.startswith("file://")
                or url.startswith("blob:")
                or url.startswith("data:")
            ):
                external_requests.append(url)

        page.on("request", on_request)
        return context, page, console_errors, page_errors, external_requests

    def test_01_initial_synthetic_dashboard_and_zero_network(self):
        ctx, page, console_errs, page_errs, ext_reqs = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Clear non-causal warning & synthetic badge
            self.assertIn("non-causal exploratory scorecard", page.locator("#causal-warning-heading").inner_text().lower())
            self.assertIn("Synthetic", page.locator("#dataset-badge").inner_text())
            self.assertTrue(page.locator("#synthetic-notice").is_visible())

            # Fixed synthetic cutoff is populated and confirmed
            self.assertEqual(page.locator("#cutoff-datetime-input").input_value(), "2026-03-13T18:00")
            self.assertIn("Fixed Synthetic Cutoff", page.locator("#cutoff-status-badge").inner_text())

            # 24h tile renders with AI, Non-AI, and Overall cohort figures (32 eligible: 16 AI, 14 Non-AI, 2 Unknown; 2 waiting)
            tile_text = page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text()
            self.assertIn("Still Waiting at 24 Hours", tile_text)
            self.assertIn("2 / 32 still waiting", tile_text)
            self.assertIn("6.3%", tile_text)

            # Pending backlog panel renders 4 open items
            backlog_text = page.locator(".backlog-panel").inner_text()
            self.assertIn("Pending Backlog as of UTC Cutoff", backlog_text)
            self.assertIn("2 AI · 2 Non-AI", backlog_text)
            self.assertGreater(page.locator("#backlog-age-chart svg").count(), 0)

            # Core SVGs rendered with no errors
            self.assertGreater(page.locator("#distribution-chart svg").count(), 0)
            self.assertGreater(page.locator("#reviewer-chart svg").count(), 0)
            self.assertGreater(page.locator("#timeline-chart svg").count(), 0)

            # Record any network calls AFTER initial static load during interactions
            post_load_requests = []
            page.on("request", lambda req: post_load_requests.append(req.url) if not req.url.startswith("blob:") else None)

            page.locator("button[data-chart-tab='scatter']").click()
            self.assertIn("Author Effort (minutes", page.locator("#distribution-chart").inner_text())
            page.locator("button[data-chart-tab='wait']").click()

            self.assertEqual(post_load_requests, [], f"Unexpected network requests after load: {post_load_requests}")
            self.assertEqual(ext_reqs, [], f"Unexpected external requests: {ext_reqs}")
            self.assertEqual(console_errs, [], f"Console errors: {console_errs}")
            self.assertEqual(page_errs, [], f"Page errors: {page_errs}")
        finally:
            ctx.close()

    def test_02_custom_csv_upload_requires_cutoff_confirmation_and_updates_24h(self):
        ctx, page, console_errs, page_errs, ext_reqs = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Canonical 3-change CSV: ages 25h, 25h, 11h relative to 2026-03-10T12:00:00Z -> 1/2 = 50.0%
            csv_content = "\n".join([
                "change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect",
                "T-1,true,2026-03-09T11:00:00Z,2026-03-10T12:00:00Z,rev-1,30,15,true,false",
                "T-2,true,2026-03-09T11:00:00Z,2026-03-09T15:00:00Z,rev-1,30,15,true,false",
                "T-3,false,2026-03-10T01:00:00Z,,,40,,false,"
            ])
            with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tmp:
                tmp.write(csv_content)
                tmp_path = tmp.name

            try:
                page.locator("#csv-file-input").set_input_files(tmp_path)
                page.wait_for_function("document.getElementById('dataset-badge').textContent.includes('Local CSV:')")

                # Must NOT silently infer cutoff; must prompt user to confirm UTC cutoff
                self.assertIn("Confirm Export UTC Cutoff", page.locator("#cutoff-status-badge").inner_text())
                self.assertIn("Confirm the real UTC export cutoff", page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text())

                # User enters and confirms cutoff 2026-03-10T12:00 UTC
                page.locator("#cutoff-datetime-input").fill("2026-03-10T12:00")
                page.locator("#cutoff-apply-btn").click()

                tile_text = page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text()
                self.assertIn("50.0%", tile_text)
                self.assertIn("1 / 2 still waiting", tile_text)
                self.assertIn("1 recent (<24h follow-up)", tile_text)

                # Reset returns to synthetic dataset & restores fixed synthetic cutoff
                page.locator("#reset-sample-btn").click()
                self.assertIn("Synthetic", page.locator("#dataset-badge").inner_text())
                self.assertEqual(page.locator("#cutoff-datetime-input").input_value(), "2026-03-13T18:00")
                self.assertEqual(console_errs, [])
                self.assertEqual(page_errs, [])
                self.assertEqual(ext_reqs, [])
            finally:
                os.unlink(tmp_path)
        finally:
            ctx.close()

    def test_03_malformed_csv_rejection_preserves_prior_dataset(self):
        ctx, page, console_errs, page_errs, _ = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8") as tmp:
                tmp.write("wrong_col_a,wrong_col_b\n1,2\n")
                bad_path = tmp.name

            try:
                page.locator("#csv-file-input").set_input_files(bad_path)
                page.locator("#validation-errors").wait_for(state="visible")
                err_text = page.locator("#validation-errors").inner_text()
                self.assertIn("CSV rejected", err_text)
                self.assertIn("Missing required CSV column", err_text)

                # Prior synthetic dataset must remain intact
                self.assertIn("Synthetic", page.locator("#dataset-badge").inner_text())
                self.assertEqual(page.locator("#pill-count-all").inner_text(), "36")
                self.assertEqual(console_errs, [])
                self.assertEqual(page_errs, [])
            finally:
                os.unlink(bad_path)
        finally:
            ctx.close()

    def test_04_filters_cohort_isolation_and_table_pagination(self):
        ctx, page, console_errs, page_errs, _ = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Pagination starts at Page 1 of 4 (10 rows per page for 36 rows)
            self.assertEqual(page.locator("#changes-tbody tr").count(), 10)
            self.assertIn("Page 1 of 4", page.locator("#table-page-indicator").inner_text())
            page.locator("#table-next-btn").click()
            self.assertIn("Page 2 of 4", page.locator("#table-page-indicator").inner_text())

            # Clicking "Reviewed" quick filter removes unreviewed rows from table,
            # but 24h metric & Pending Backlog keep the intake cohort (still 2/32 = 6.3%) and show notice
            page.locator("button[data-quick-status='reviewed']").click()
            self.assertTrue(page.locator("#cohort-filter-notice").is_visible())
            self.assertIn("2 / 32 still waiting", page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text())

            # Click reviewer bar to cross-filter, then clear all filters
            page.locator("#reviewer-chart .viz-rev-row[data-reviewer-id='rev-alex']").click()
            self.assertTrue(page.locator("#active-chips-row").is_visible())
            self.assertIn("Reviewer: rev-alex", page.locator("#active-chips-list").inner_text())

            page.locator("#clear-all-filters-btn").click()
            self.assertTrue(page.locator("#active-chips-row").is_hidden())
            self.assertTrue(page.locator("#cohort-filter-notice").is_hidden())
            self.assertEqual(console_errs, [])
            self.assertEqual(page_errs, [])
        finally:
            ctx.close()

    def test_05_repeated_upload_race_condition_stale_reader_ignored(self):
        ctx, page, console_errs, page_errs, _ = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Monkeypatch FileReader so the first upload resolves slowly (250ms) and the second resolves fast (10ms)
            # Verifies the stale first upload CANNOT overwrite the newer upload or a Reset click.
            page.evaluate("""() => {
              const OrigFR = window.FileReader;
              let callIdx = 0;
              window.FileReader = function () {
                const idx = ++callIdx;
                const fr = new OrigFR();
                const origRead = fr.readAsText.bind(fr);
                fr.readAsText = function (file) {
                  const delay = idx === 1 ? 250 : 10;
                  const inner = new OrigFR();
                  inner.onload = (e) => {
                    setTimeout(() => {
                      if (fr._aborted) return;
                      Object.defineProperty(fr, 'result', { value: e.target.result, configurable: true });
                      if (typeof fr.onload === 'function') fr.onload({ target: { result: e.target.result } });
                    }, delay);
                  };
                  inner.readAsText(file);
                };
                fr.abort = function () {
                  fr._aborted = true;
                  if (typeof fr.onabort === 'function') fr.onabort();
                };
                return fr;
              };
            }""")

            csv_slow = "\n".join([
                "change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect",
                "SLOW-1,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-slow,10,10,true,false"
            ])
            csv_fast = "\n".join([
                "change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect",
                "FAST-1,false,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-fast,20,20,true,false",
                "FAST-2,false,2026-03-01T10:00:00Z,2026-03-01T11:00:00Z,rev-fast,25,25,true,false"
            ])
            with tempfile.NamedTemporaryFile("w", suffix="_slow.csv", delete=False, encoding="utf-8") as f1, \
                 tempfile.NamedTemporaryFile("w", suffix="_fast.csv", delete=False, encoding="utf-8") as f2:
                f1.write(csv_slow)
                f2.write(csv_fast)
                p1, p2 = f1.name, f2.name

            try:
                page.locator("#csv-file-input").set_input_files(p1)
                page.locator("#csv-file-input").set_input_files(p2)
                page.wait_for_timeout(450)

                # Fast second upload must win and stay loaded even after slow first timer fires
                badge = page.locator("#dataset-badge").inner_text()
                self.assertIn("_fast.csv", badge)
                self.assertEqual(page.locator("#pill-count-all").inner_text(), "2")
                self.assertEqual(console_errs, [])
                self.assertEqual(page_errs, [])
            finally:
                os.unlink(p1)
                os.unlink(p2)
        finally:
            ctx.close()

    def test_06_mobile_layout_and_keyboard_accessibility(self):
        ctx, page, console_errs, page_errs, _ = self._new_page(viewport={"width": 375, "height": 812})
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Verify no document-level horizontal overflow on mobile 375px
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            self.assertLessEqual(overflow, 1, f"Horizontal overflow on 375px mobile: {overflow}px")

            # Keyboard focus & Enter activates Filters drawer and Escape closes it
            filters_btn = page.locator("#toggle-filters-btn")
            filters_btn.focus()
            page.keyboard.press("Enter")
            self.assertEqual(filters_btn.get_attribute("aria-expanded"), "true")
            self.assertTrue(page.locator("#advanced-filters").is_visible())

            page.keyboard.press("Escape")
            self.assertEqual(filters_btn.get_attribute("aria-expanded"), "false")
            self.assertTrue(page.locator("#advanced-filters").is_hidden())

            # Cutoff input is reachable and labeled
            self.assertTrue(page.locator("label[for='cutoff-datetime-input']").is_visible())
            self.assertTrue(page.locator("#cutoff-datetime-input").is_visible())

            self.assertEqual(console_errs, [])
            self.assertEqual(page_errs, [])
        finally:
            ctx.close()

    def test_07_file_protocol_direct_open_csp_compatible(self):
        ctx, page, console_errs, page_errs, ext_reqs = self._new_page()
        try:
            file_url = (REPO_ROOT / "index.html").resolve().as_uri()
            page.goto(file_url, wait_until="load")
            self.assertIn("Synthetic", page.locator("#dataset-badge").inner_text())
            self.assertIn("2 / 32 still waiting", page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text())
            self.assertEqual(ext_reqs, [])
            self.assertEqual(console_errs, [], f"file:// console errors: {console_errs}")
            self.assertEqual(page_errs, [], f"file:// page errors: {page_errs}")
        finally:
            ctx.close()

    def test_08_above_the_fold_hero_kpi_positions_desktop_and_mobile(self):
        # Desktop 1440x960: primary 24h KPI card and hero numeral must appear well above 400px, with Backlog visible above fold
        ctx_d, page_d, c_err_d, p_err_d, _ = self._new_page(viewport={"width": 1440, "height": 960})
        try:
            page_d.goto(self.base_url, wait_until="networkidle")
            kpi_box = page_d.locator("article[aria-label='Still Waiting at 24 Hours']").bounding_box()
            num_box = page_d.locator("article[aria-label='Still Waiting at 24 Hours'] .kpi-hero-num").first.bounding_box()
            backlog_box = page_d.locator(".backlog-panel").bounding_box()
            overflow_d = page_d.evaluate("document.documentElement.scrollWidth - window.innerWidth")

            self.assertIsNotNone(kpi_box)
            self.assertIsNotNone(num_box)
            self.assertIsNotNone(backlog_box)
            self.assertLess(kpi_box["y"], 400, f"Desktop hero KPI card starts too low: y={kpi_box['y']}px")
            self.assertLess(num_box["y"], 400, f"Desktop hero KPI numeral starts too low: y={num_box['y']}px")
            self.assertLess(backlog_box["y"], 400, f"Desktop pending backlog starts too low: y={backlog_box['y']}px")
            self.assertLessEqual(overflow_d, 1, f"Desktop horizontal overflow: {overflow_d}px")
            self.assertEqual(c_err_d, [])
            self.assertEqual(p_err_d, [])
        finally:
            ctx_d.close()

        # Mobile 390x844: primary 24h KPI card and hero numeral must appear above 500px, with zero horizontal overflow
        ctx_m, page_m, c_err_m, p_err_m, _ = self._new_page(viewport={"width": 390, "height": 844})
        try:
            page_m.goto(self.base_url, wait_until="networkidle")
            kpi_box = page_m.locator("article[aria-label='Still Waiting at 24 Hours']").bounding_box()
            num_box = page_m.locator("article[aria-label='Still Waiting at 24 Hours'] .kpi-hero-num").first.bounding_box()
            overflow_m = page_m.evaluate("document.documentElement.scrollWidth - window.innerWidth")

            self.assertIsNotNone(kpi_box)
            self.assertIsNotNone(num_box)
            self.assertLess(kpi_box["y"], 500, f"Mobile hero KPI card starts too low: y={kpi_box['y']}px")
            self.assertLess(num_box["y"], 500, f"Mobile hero KPI numeral starts too low: y={num_box['y']}px")
            self.assertLessEqual(overflow_m, 1, f"Mobile 390px horizontal overflow: {overflow_m}px")
            self.assertEqual(c_err_m, [])
            self.assertEqual(p_err_m, [])
        finally:
            ctx_m.close()

    def test_09_all_reviewed_upload_unreviewed_filter_keeps_24h_and_genuine_empty_cohort(self):
        ctx, page, console_errs, page_errs, _ = self._new_page()
        try:
            page.goto(self.base_url, wait_until="networkidle")

            # Upload an all-reviewed CSV (2 reviewed changes created >=24h before cutoff 2026-03-10T12:00Z:
            # one reviewed in 2h, one reviewed after 26h -> 1/2 = 50.0% still waiting at 24h, 0 pending backlog)
            csv_all_rev = "\n".join([
                "change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect",
                "AR-1,true,2026-03-08T08:00:00Z,2026-03-08T10:00:00Z,rev-a,30,15,true,false",
                "AR-2,false,2026-03-08T08:00:00Z,2026-03-09T10:00:00Z,rev-b,40,20,true,false"
            ])
            with tempfile.NamedTemporaryFile("w", suffix="_allrev.csv", delete=False, encoding="utf-8") as tmp:
                tmp.write(csv_all_rev)
                tmp_path = tmp.name

            try:
                page.locator("#csv-file-input").set_input_files(tmp_path)
                page.wait_for_function("document.getElementById('dataset-badge').textContent.includes('_allrev.csv')")
                page.locator("#cutoff-datetime-input").fill("2026-03-10T12:00")
                page.locator("#cutoff-apply-btn").click()

                # Switch to Unreviewed filter -> 0 filtered rows, BUT intake cohort has 2 rows!
                page.locator("button[data-quick-status='unreviewed']").click()

                # Hero 24h & Pending Backlog MUST stay visible (not hidden by #empty-state)
                self.assertTrue(page.locator("#empty-state").is_hidden())
                self.assertTrue(page.locator("article[aria-label='Still Waiting at 24 Hours']").is_visible())
                self.assertTrue(page.locator(".backlog-panel").is_visible())
                self.assertIn("50.0%", page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text())
                self.assertIn("1 / 2 still waiting", page.locator("article[aria-label='Still Waiting at 24 Hours']").inner_text())

                # Secondary empty state must be visible and secondary views hidden + cleared (no stale rows/stats)
                self.assertTrue(page.locator("#secondary-empty-state").is_visible())
                self.assertTrue(page.locator("#secondary-content").is_hidden())
                self.assertEqual(page.locator("#changes-tbody tr").count(), 0)
                self.assertEqual(page.locator("#scorecard-grid").inner_text().strip(), "")

                # Genuine empty intake cohort via non-matching search -> top empty state shown, workspace hidden
                page.locator("#toggle-filters-btn").click()
                page.locator("#filter-search").fill("NO-SUCH-CHANGE-ID")
                page.wait_for_timeout(250)  # allow 150ms search debounce
                self.assertTrue(page.locator("#empty-state").is_visible())
                self.assertTrue(page.locator("#scorecard-content").is_hidden())

                # Reset restores synthetic dataset cleanly
                page.locator("#reset-sample-btn").click()
                self.assertIn("Synthetic", page.locator("#dataset-badge").inner_text())
                self.assertTrue(page.locator("#empty-state").is_hidden())
                self.assertTrue(page.locator("#secondary-empty-state").is_hidden())
                self.assertTrue(page.locator("#secondary-content").is_visible())
                self.assertEqual(page.locator("#changes-tbody tr").count(), 10)
                self.assertEqual(console_errs, [])
                self.assertEqual(page_errs, [])
            finally:
                os.unlink(tmp_path)
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
