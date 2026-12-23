/**
 * Review Queue Lens — Interactive Workbench Controller
 *
 * Strictly client-side. No data is transmitted over the network.
 */
(function () {
  'use strict';

  var ns = window.ReviewQueueLens || {};
  var Parser = ns.Parser;
  var Metrics = ns.Metrics;
  var Charts = ns.Charts;
  var SampleData = ns.SampleData;

  if (!Parser || !Metrics || !Charts || !SampleData) {
    console.error('Review Queue Lens modules failed to load.');
    return;
  }

  var state = {
    isSynthetic: true,
    datasetLabel: SampleData.SYNTHETIC_METADATA.name,
    allRecords: [],
    filteredRecords: [],
    cohortRecords: [],
    warnings: [],
    extraColumns: [],
    topK: 2,
    activeChartTab: 'wait', // 'wait' | 'authorEffort' | 'reviewEffort' | 'scatter'
    timelineMode: 'waitSeries', // 'waitSeries' | 'dailyIntake'
    selectedChangeId: null,
    page: 1,
    pageSize: 10,
    sortField: 'createdAtMs',
    sortDir: 'asc',
    cutoffMs: Date.parse(SampleData.SYNTHETIC_METADATA.observationCutoffIso),
    cutoffConfirmed: true,
    activeFileReader: null,
    uploadToken: 0,
    filters: {
      search: '',
      createdFrom: '',
      createdTo: '',
      reviewStatus: 'all',
      reviewerFilter: { mode: 'all', value: null },
      hideFlagged: false,
      onlyFlagged: false
    }
  };

  var el = {
    globalDropOverlay: document.getElementById('global-drop-overlay'),
    datasetBadge: document.getElementById('dataset-badge'),
    syntheticNotice: document.getElementById('synthetic-notice'),
    syntheticDeadlineNote: document.getElementById('synthetic-deadline-note'),

    fileInput: document.getElementById('csv-file-input'),
    uploadTrigger: document.getElementById('upload-trigger'),
    toggleDataDrawerBtn: document.getElementById('toggle-data-drawer-btn'),
    closeDataDrawerBtn: document.getElementById('close-data-drawer-btn'),
    demoOpenGuideBtn: document.getElementById('demo-open-guide-btn'),
    demoDownloadBtn: document.getElementById('demo-download-btn'),
    downloadSampleBtn: document.getElementById('download-sample-btn'),
    resetSampleBtn: document.getElementById('reset-sample-btn'),
    drawerResetBtn: document.getElementById('drawer-reset-btn'),
    dataDrawer: document.getElementById('data-drawer'),
    dropzone: document.getElementById('dropzone'),

    jumpToLimitsLink: document.getElementById('jump-to-limits-link'),
    limitsDetails: document.getElementById('limits-details'),

    uploadStatus: document.getElementById('upload-status'),
    validationErrors: document.getElementById('validation-errors'),
    qualityWarnings: document.getElementById('quality-warnings'),

    pillCountAll: document.getElementById('pill-count-all'),
    pillCountReviewed: document.getElementById('pill-count-reviewed'),
    pillCountUnreviewed: document.getElementById('pill-count-unreviewed'),
    pillCountFlagged: document.getElementById('pill-count-flagged'),
    countAi: document.getElementById('count-ai'),
    countNonAi: document.getElementById('count-nonai'),
    countUnknownAi: document.getElementById('count-unknown-ai'),
    chipUnknownWrap: document.getElementById('chip-unknown-wrap'),

    toggleFiltersBtn: document.getElementById('toggle-filters-btn'),
    activeFilterBadge: document.getElementById('active-filter-badge'),
    activeChipsRow: document.getElementById('active-chips-row'),
    activeChipsList: document.getElementById('active-chips-list'),
    filterCount: document.getElementById('filter-count'),
    clearAllFiltersBtn: document.getElementById('clear-all-filters-btn'),
    advancedFilters: document.getElementById('advanced-filters'),

    filterSearch: document.getElementById('filter-search'),
    filterFrom: document.getElementById('filter-from'),
    filterTo: document.getElementById('filter-to'),
    filterStatus: document.getElementById('filter-status'),
    filterReviewer: document.getElementById('filter-reviewer'),
    filterHideFlagged: document.getElementById('filter-hide-flagged'),
    resetFiltersBtn: document.getElementById('reset-filters-btn'),
    emptyResetFiltersBtn: document.getElementById('empty-reset-filters-btn'),

    cutoffBar: document.getElementById('cutoff-bar'),
    cutoffStatusBadge: document.getElementById('cutoff-status-badge'),
    cutoffInput: document.getElementById('cutoff-datetime-input'),
    cutoffApplyBtn: document.getElementById('cutoff-apply-btn'),
    cutoffNowBtn: document.getElementById('cutoff-now-btn'),
    mobileCutoffNowBtn: document.getElementById('mobile-cutoff-now-btn'),
    cutoffWarning: document.getElementById('cutoff-warning'),

    emptyState: document.getElementById('empty-state'),
    scorecardContent: document.getElementById('scorecard-content'),
    secondaryEmptyState: document.getElementById('secondary-empty-state'),
    secondaryResetFiltersBtn: document.getElementById('secondary-reset-filters-btn'),
    secondaryContent: document.getElementById('secondary-content'),
    hero24hSlot: document.getElementById('hero-24h-slot'),
    contextualNotices: document.getElementById('contextual-notices'),
    cohortFilterNotice: document.getElementById('cohort-filter-notice'),
    unknownAiCallout: document.getElementById('unknown-ai-callout'),
    scorecardGrid: document.getElementById('scorecard-grid'),

    backlogCohortTag: document.getElementById('backlog-cohort-tag'),
    backlogStats: document.getElementById('backlog-stats'),
    backlogAgeChart: document.getElementById('backlog-age-chart'),
    backlogFooter: document.getElementById('backlog-footer'),

    distributionChart: document.getElementById('distribution-chart'),
    selectionInspector: document.getElementById('selection-inspector'),
    distributionFooter: document.getElementById('distribution-footer'),

    concentrationGauge: document.getElementById('concentration-gauge'),
    concentrationSummary: document.getElementById('concentration-summary'),
    reviewerChart: document.getElementById('reviewer-chart'),

    timelineSubtitle: document.getElementById('timeline-subtitle'),
    timelineChart: document.getElementById('timeline-chart'),
    timelineFooter: document.getElementById('timeline-footer'),

    tableShowingLabel: document.getElementById('table-showing-label'),
    pageSizeSelect: document.getElementById('page-size-select'),
    tablePrevBtn: document.getElementById('table-prev-btn'),
    tableNextBtn: document.getElementById('table-next-btn'),
    tablePageIndicator: document.getElementById('table-page-indicator'),
    changesTbody: document.getElementById('changes-tbody')
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatWaitHours(minutes) {
    if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
    var hours = minutes / 60;
    if (hours < 1) return Math.round(minutes) + ' min';
    return hours.toFixed(1) + ' h';
  }

  function formatWaitDetail(minutes) {
    if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '';
    return Math.round(minutes) + ' min';
  }

  function formatMinutes(minutes) {
    if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
    return (Math.round(minutes * 10) / 10) + ' min';
  }

  function formatPercent(rate) {
    if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
    return (rate * 100).toFixed(1) + '%';
  }

  function formatIsoShort(ms) {
    if (ms === null || !Number.isFinite(ms)) return null;
    return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + 'Z';
  }

  function formatUtcForDatetimeLocal(ms) {
    if (ms === null || !Number.isFinite(ms)) return '';
    return new Date(ms).toISOString().slice(0, 16);
  }

  function parseDatetimeLocalAsUtc(val) {
    if (!val || typeof val !== 'string') return null;
    var trimmed = val.trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) return null;
    var iso = trimmed.length === 16 ? trimmed + ':00Z' : trimmed + 'Z';
    var ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }

  function debounce(fn, waitMs) {
    var timer = null;
    return function () {
      var ctx = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(ctx, args);
      }, waitMs);
    };
  }

  function cancelPendingFileRead() {
    state.uploadToken++;
    if (state.activeFileReader) {
      try {
        state.activeFileReader.abort();
      } catch (e) {
        // Ignore abort errors on already-completed readers
      }
      state.activeFileReader = null;
    }
  }

  function setDrawerOpen(panelEl, toggleBtnEl, isOpen) {
    if (!panelEl) return;
    panelEl.classList.toggle('hidden', !isOpen);
    if (toggleBtnEl) {
      toggleBtnEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }

  function downloadSampleCsv() {
    var blob = new Blob([SampleData.SYNTHETIC_CSV], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = SampleData.SYNTHETIC_METADATA.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function loadCsvText(csvText, options) {
    var result = Parser.parseReviewQueueCsv(csvText);
    if (!result.ok) {
      renderValidationErrors(result.errors);
      el.uploadStatus.textContent = '';
      return false;
    }

    hideValidationErrors();
    state.isSynthetic = Boolean(options.isSynthetic);
    state.datasetLabel = options.label;
    state.allRecords = result.records;
    state.warnings = result.warnings;
    state.extraColumns = result.extraColumns;
    state.selectedChangeId = null;
    state.page = 1;

    if (state.isSynthetic) {
      state.cutoffMs = Date.parse(SampleData.SYNTHETIC_METADATA.observationCutoffIso);
      state.cutoffConfirmed = true;
      el.cutoffInput.value = formatUtcForDatetimeLocal(state.cutoffMs);
    } else {
      // For uploaded CSVs, require the user to explicitly enter/confirm the real export UTC cutoff
      // rather than silently inferring it from the last review timestamp.
      state.cutoffMs = null;
      state.cutoffConfirmed = false;
      el.cutoffInput.value = '';
    }

    populateReviewerFilter(result.records);
    resetFiltersState();
    renderHeaderBadge();
    renderQualityWarnings(result.warnings, result.extraColumns);
    updateQuickPillCounts(result.records);

    el.uploadStatus.textContent = options.statusMessage || '';

    if (!options.isSynthetic) {
      setDrawerOpen(el.dataDrawer, el.toggleDataDrawerBtn, false);
    }

    renderAll();
    return true;
  }

  function renderValidationErrors(errors) {
    var maxShown = 12;
    var items = errors.slice(0, maxShown).map(function (msg) {
      return '<li>' + escapeHtml(msg) + '</li>';
    });
    if (errors.length > maxShown) {
      items.push('<li>… and ' + (errors.length - maxShown) + ' more validation error(s).</li>');
    }
    el.validationErrors.innerHTML =
      '<h3>CSV rejected — malformed input (' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ')</h3>' +
      '<p>Your previous dataset remains loaded. Fix the issues below and re-upload:</p>' +
      '<ul>' + items.join('') + '</ul>';
    el.validationErrors.classList.remove('hidden');
  }

  function hideValidationErrors() {
    el.validationErrors.innerHTML = '';
    el.validationErrors.classList.add('hidden');
  }

  function renderQualityWarnings(warnings, extraColumns) {
    var parts = [];
    if (warnings.length > 0) {
      var listItems = warnings.map(function (w) {
        return '<li>' + escapeHtml(w.message) + '</li>';
      });
      var idsPreview = warnings.slice(0, 3).map(function (w) {
        return '<code>' + escapeHtml(w.changeId) + '</code>';
      }).join(', ');
      parts.push(
        '<details>' +
          '<summary>' +
            '<span><strong>Quality flag:</strong> ' + warnings.length + ' reversed timestamp' +
            (warnings.length === 1 ? '' : 's') + ' (' + idsPreview + (warnings.length > 3 ? ', …' : '') +
            ') excluded</span>' +
            '<span class="muted-text">Details ▾</span>' +
          '</summary>' +
          '<ul>' + listItems.join('') + '</ul>' +
        '</details>'
      );
    }
    if (extraColumns && extraColumns.length > 0) {
      parts.push(
        '<div style="margin-top:4px;color:var(--text-muted);">Ignored ' + extraColumns.length +
        ' extra column(s): ' +
        extraColumns.map(function (c) { return '<code>' + escapeHtml(c) + '</code>'; }).join(', ') + '.</div>'
      );
    }

    if (parts.length > 0) {
      el.qualityWarnings.innerHTML = parts.join('');
      el.qualityWarnings.classList.remove('hidden');
    } else {
      el.qualityWarnings.innerHTML = '';
      el.qualityWarnings.classList.add('hidden');
    }
  }

  function renderHeaderBadge() {
    if (state.isSynthetic) {
      el.datasetBadge.textContent = 'Synthetic · ' + state.allRecords.length + ' changes';
      el.datasetBadge.className = 'badge badge-synthetic';
      el.syntheticNotice.classList.remove('hidden');
    } else {
      el.datasetBadge.textContent = 'Local CSV: ' + state.datasetLabel + ' (' + state.allRecords.length + ')';
      el.datasetBadge.className = 'badge badge-uploaded';
      el.syntheticNotice.classList.add('hidden');
    }
  }

  function updateQuickPillCounts(records) {
    var reviewed = 0;
    var unreviewed = 0;
    var flagged = 0;
    for (var i = 0; i < records.length; i++) {
      if (records[i].timestampOrderInvalid) flagged++;
      if (records[i].firstReviewAtMs === null) unreviewed++;
      else reviewed++;
    }
    el.pillCountAll.textContent = String(records.length);
    el.pillCountReviewed.textContent = String(reviewed);
    el.pillCountUnreviewed.textContent = String(unreviewed);
    el.pillCountFlagged.textContent = String(flagged);
  }

  function populateReviewerFilter(records) {
    var set = new Set();
    var hasMissing = false;
    for (var i = 0; i < records.length; i++) {
      if (records[i].reviewerId) set.add(records[i].reviewerId);
      else hasMissing = true;
    }
    var sorted = Array.from(set).sort();
    var html = '<option value="mode:all">All reviewers</option>';
    for (var j = 0; j < sorted.length; j++) {
      html += '<option value="exact:' + escapeHtml(sorted[j]) + '">' + escapeHtml(sorted[j]) + '</option>';
    }
    if (hasMissing) {
      html += '<option value="mode:missing">Missing / Unassigned reviewer</option>';
    }
    el.filterReviewer.innerHTML = html;
  }

  function resetFiltersState() {
    state.filters = {
      search: '',
      createdFrom: '',
      createdTo: '',
      reviewStatus: 'all',
      reviewerFilter: { mode: 'all', value: null },
      hideFlagged: false,
      onlyFlagged: false
    };
    syncFilterControlsFromState();
  }

  function syncFilterControlsFromState() {
    var f = state.filters;
    el.filterSearch.value = f.search;
    el.filterFrom.value = f.createdFrom;
    el.filterTo.value = f.createdTo;
    el.filterStatus.value = f.reviewStatus;
    el.filterHideFlagged.checked = f.hideFlagged;

    if (f.reviewerFilter.mode === 'missing') {
      el.filterReviewer.value = 'mode:missing';
    } else if (f.reviewerFilter.mode === 'exact') {
      el.filterReviewer.value = 'exact:' + f.reviewerFilter.value;
    } else {
      el.filterReviewer.value = 'mode:all';
    }

    var activePill = 'all';
    if (f.onlyFlagged) activePill = 'flagged';
    else if (f.reviewStatus === 'reviewed') activePill = 'reviewed';
    else if (f.reviewStatus === 'unreviewed') activePill = 'unreviewed';

    var pills = document.querySelectorAll('.pill-btn[data-quick-status]');
    for (var i = 0; i < pills.length; i++) {
      var isAct = pills[i].getAttribute('data-quick-status') === activePill;
      pills[i].classList.toggle('is-active', isAct);
      pills[i].setAttribute('aria-pressed', isAct ? 'true' : 'false');
    }
  }

  function renderActiveFilterChips(filteredCount) {
    var f = state.filters;
    var chips = [];

    if (f.search.trim()) {
      chips.push({ key: 'search', label: 'Search: "' + f.search.trim() + '"' });
    }
    if (f.createdFrom && f.createdTo && f.createdFrom === f.createdTo) {
      chips.push({ key: 'dateRange', label: 'Date: ' + f.createdFrom + ' UTC' });
    } else {
      if (f.createdFrom) chips.push({ key: 'createdFrom', label: 'From: ' + f.createdFrom });
      if (f.createdTo) chips.push({ key: 'createdTo', label: 'To: ' + f.createdTo });
    }
    if (f.reviewStatus !== 'all') {
      chips.push({
        key: 'reviewStatus',
        label: f.reviewStatus === 'reviewed' ? 'Reviewed only' : 'Unreviewed only'
      });
    }
    if (f.reviewerFilter.mode === 'missing') {
      chips.push({ key: 'reviewer', label: 'Reviewer: Missing' });
    } else if (f.reviewerFilter.mode === 'exact') {
      chips.push({ key: 'reviewer', label: 'Reviewer: ' + f.reviewerFilter.value });
    }
    if (f.hideFlagged) {
      chips.push({ key: 'hideFlagged', label: 'Hide flagged order' });
    }
    if (f.onlyFlagged) {
      chips.push({ key: 'onlyFlagged', label: 'Flagged order only' });
    }

    if (chips.length > 0) {
      el.activeFilterBadge.textContent = String(chips.length);
      el.activeFilterBadge.classList.remove('hidden');
      el.activeChipsRow.classList.remove('hidden');
      el.filterCount.textContent = 'Showing ' + filteredCount + ' of ' + state.allRecords.length + ' changes';
      el.activeChipsList.innerHTML = chips.map(function (c) {
        return (
          '<span class="filter-chip">' +
            escapeHtml(c.label) +
            '<button type="button" data-remove-chip="' + escapeHtml(c.key) +
            '" aria-label="Remove filter ' + escapeHtml(c.label) + '">×</button>' +
          '</span>'
        );
      }).join('');
    } else {
      el.activeFilterBadge.classList.add('hidden');
      el.activeChipsRow.classList.add('hidden');
      el.activeChipsList.innerHTML = '';
    }
  }

  function renderCutoffBar(horizon) {
    var activeCutoffMs = state.cutoffConfirmed ? state.cutoffMs : null;
    var needsConfirm = !state.cutoffConfirmed || activeCutoffMs === null;

    el.cutoffBar.classList.toggle('needs-confirm', needsConfirm);
    if (needsConfirm) {
      el.cutoffStatusBadge.textContent = 'Confirm Export UTC Cutoff';
      el.cutoffStatusBadge.className = 'cutoff-status-text is-warn';
    } else if (state.isSynthetic && activeCutoffMs === Date.parse(SampleData.SYNTHETIC_METADATA.observationCutoffIso)) {
      el.cutoffStatusBadge.textContent = 'Fixed Synthetic Cutoff';
      el.cutoffStatusBadge.className = 'cutoff-status-text';
    } else {
      el.cutoffStatusBadge.textContent = 'Confirmed UTC · ' + formatIsoShort(activeCutoffMs);
      el.cutoffStatusBadge.className = 'cutoff-status-text is-ok';
    }

    var warnMsgs = [];
    if (needsConfirm) {
      warnMsgs.push(
        'Enter the real UTC timestamp when this CSV was exported and click "Confirm UTC Cutoff" to compute ' +
        '"Still waiting at 24 hours" and Pending Backlog without inferring a cutoff from the last review.'
      );
    } else if (horizon && horizon.stillWaiting24h && horizon.stillWaiting24h.overall) {
      var ov = horizon.stillWaiting24h.overall;
      var bk = horizon.pendingBacklog;
      if (ov.createdAfterCutoffCount > 0) {
        warnMsgs.push(
          ov.createdAfterCutoffCount + ' change' + (ov.createdAfterCutoffCount === 1 ? '' : 's') +
          ' created after the UTC cutoff were excluded from the 24h denominator and pending backlog.'
        );
      }
      var afterRevCount = Math.max(ov.reviewAfterCutoffCount || 0, (bk && bk.reviewAfterCutoffCount) || 0);
      if (afterRevCount > 0) {
        warnMsgs.push(
          afterRevCount + ' review' + (afterRevCount === 1 ? '' : 's') +
          ' occurred after the selected UTC cutoff and are treated as not yet observed at cutoff.'
        );
      }
    }

    if (warnMsgs.length > 0) {
      el.cutoffWarning.textContent = warnMsgs.join(' ');
      el.cutoffWarning.classList.remove('hidden');
    } else {
      el.cutoffWarning.textContent = '';
      el.cutoffWarning.classList.add('hidden');
    }
  }

  function renderAll() {
    syncFilterControlsFromState();
    var filtered = Metrics.filterRecords(state.allRecords, state.filters);
    var cohort = Metrics.filterIntakeCohort(state.allRecords, state.filters);
    state.filteredRecords = filtered;
    state.cohortRecords = cohort;

    if (state.selectedChangeId) {
      var stillPresent = filtered.some(function (r) { return r.changeId === state.selectedChangeId; });
      if (!stillPresent) state.selectedChangeId = null;
    }

    var activeCutoffMs = state.cutoffConfirmed ? state.cutoffMs : null;
    var scorecard = Metrics.computeScorecard(filtered, { topK: state.topK, cutoffMs: activeCutoffMs });
    var horizon = Metrics.computeHorizonSummary(cohort, activeCutoffMs);

    renderCutoffBar(horizon);

    el.countAi.textContent = String(scorecard.counts.ai);
    el.countNonAi.textContent = String(scorecard.counts.nonAi);
    el.countUnknownAi.textContent = String(scorecard.counts.unknownAi);
    el.chipUnknownWrap.classList.toggle('hidden', scorecard.counts.unknownAi === 0);

    renderActiveFilterChips(filtered.length);

    // Genuine empty intake cohort: hide entire workspace, clear stale content, show top empty state
    if (cohort.length === 0 && filtered.length === 0) {
      el.emptyState.classList.remove('hidden');
      el.scorecardContent.classList.add('hidden');
      el.hero24hSlot.innerHTML = '';
      el.scorecardGrid.innerHTML = '';
      el.changesTbody.innerHTML = '';
      return;
    }

    el.emptyState.classList.add('hidden');
    el.scorecardContent.classList.remove('hidden');

    var hasIncompatibleFilter =
      state.filters.reviewStatus !== 'all' || state.filters.reviewerFilter.mode !== 'all';
    if (hasIncompatibleFilter) {
      el.cohortFilterNotice.textContent =
        '24h metric & Pending Backlog use the intake cohort (n=' + cohort.length +
        '), ignoring review-status/reviewer filters to avoid hiding unreviewed items.';
      el.cohortFilterNotice.classList.remove('hidden');
    } else {
      el.cohortFilterNotice.classList.add('hidden');
    }

    var unknownCount = Math.max(scorecard.counts.unknownAi, horizon.counts.unknownAi);
    if (unknownCount > 0) {
      el.unknownAiCallout.textContent =
        unknownCount + ' unknown-AI change' + (unknownCount === 1 ? '' : 's') +
        ' included in Overall 24h & charts, excluded from AI vs. Non-AI split.';
      el.unknownAiCallout.classList.remove('hidden');
    } else {
      el.unknownAiCallout.classList.add('hidden');
    }

    el.contextualNotices.classList.toggle('hidden', !hasIncompatibleFilter && unknownCount === 0);

    // Always render 24h hero & pending backlog from the non-empty intake cohort
    el.hero24hSlot.innerHTML = buildStillWaiting24hTile(horizon, hasIncompatibleFilter);
    renderBacklogSection(horizon.pendingBacklog, cohort.length, hasIncompatibleFilter);

    // If review-status or reviewer filter yields 0 rows while intake cohort > 0:
    // keep 24h/backlog visible, show secondary empty state, and clear secondary views so no stale stats linger
    if (filtered.length === 0) {
      el.secondaryEmptyState.classList.remove('hidden');
      el.secondaryContent.classList.add('hidden');
      el.scorecardGrid.innerHTML = '';
      el.distributionChart.innerHTML = '';
      el.distributionFooter.textContent = '';
      el.concentrationGauge.innerHTML = '';
      el.concentrationSummary.innerHTML = '';
      el.reviewerChart.innerHTML = '';
      el.timelineChart.innerHTML = '';
      el.timelineFooter.textContent = '';
      el.changesTbody.innerHTML = '';
      renderInspector(null, false);
      return;
    }

    el.secondaryEmptyState.classList.add('hidden');
    el.secondaryContent.classList.remove('hidden');

    renderScorecardGrid(scorecard);
    renderDistributionExplorer(filtered);
    renderInspector(findRecordById(state.selectedChangeId), Boolean(state.selectedChangeId));
    renderConcentrationSection(scorecard.overall.concentration);
    renderTimelineSection(filtered);
    renderTable(filtered);
  }

  function findRecordById(changeId) {
    if (!changeId) return null;
    for (var i = 0; i < state.filteredRecords.length; i++) {
      if (state.filteredRecords[i].changeId === changeId) return state.filteredRecords[i];
    }
    return null;
  }

  function buildWaitDenomText(waitStat) {
    var parts = ['n=' + waitStat.validCount, waitStat.missingCount + ' missing'];
    var reasons = [];
    if (waitStat.unreviewedCount > 0) reasons.push(waitStat.unreviewedCount + ' unreviewed');
    if (waitStat.invalidTimestampOrderCount > 0) reasons.push(waitStat.invalidTimestampOrderCount + ' invalid');
    if (waitStat.missingCreatedAtCount > 0) reasons.push(waitStat.missingCreatedAtCount + ' no created');
    if (reasons.length > 0) parts.push('(' + reasons.join(', ') + ')');
    return parts.join(' · ');
  }

  function buildConcentrationDenomText(conc) {
    var parts = ['n=' + conc.validCount, conc.missingCount + ' excluded'];
    var reasons = [];
    if (conc.unreviewedCount > 0) {
      var u = conc.unreviewedCount + ' unreviewed';
      if (conc.preassignedUnreviewedCount > 0) u += ' (' + conc.preassignedUnreviewedCount + ' preassigned)';
      reasons.push(u);
    }
    if (conc.invalidTimestampOrderCount > 0) reasons.push(conc.invalidTimestampOrderCount + ' invalid');
    if (conc.reviewedMissingReviewerCount > 0) reasons.push(conc.reviewedMissingReviewerCount + ' no reviewer');
    if (reasons.length > 0) parts.push('(' + reasons.join(', ') + ')');
    return parts.join(' · ');
  }

  function buildKpiTile(cfg) {
    var aiPct = (cfg.aiValue !== null && cfg.maxBar > 0) ? Math.min(100, (cfg.aiValue / cfg.maxBar) * 100) : 0;
    var nonAiPct = (cfg.nonAiValue !== null && cfg.maxBar > 0) ? Math.min(100, (cfg.nonAiValue / cfg.maxBar) * 100) : 0;
    var isClickable = Boolean(cfg.chartTab);
    var isActiveTab = isClickable && state.activeChartTab === cfg.chartTab;

    var tileAttrs = isClickable
      ? ' class="kpi-tile kpi-tile-clickable' + (isActiveTab ? ' is-chart-active' : '') +
        '" tabindex="0" role="button" data-focus-chart="' + escapeHtml(cfg.chartTab) +
        '" aria-label="' + escapeHtml(cfg.title + '. Click to inspect distribution chart.') + '"'
      : ' class="kpi-tile"';

    return (
      '<article' + tileAttrs + '>' +
        '<div class="kpi-tile-top">' +
          '<h3 class="kpi-tile-title">' + escapeHtml(cfg.title) + '</h3>' +
          '<span class="kpi-tile-badge">' +
            escapeHtml(cfg.unit) +
            (isClickable ? ' <span class="kpi-drill-arrow" aria-hidden="true">↗</span>' : '') +
          '</span>' +
        '</div>' +
        '<div class="kpi-pair">' +
          '<div class="kpi-metric-col">' +
            '<span class="kpi-group-tag kpi-group-ai">AI-Assisted</span>' +
            '<div class="kpi-hero-num">' + escapeHtml(cfg.aiDisplay) + '</div>' +
            '<div class="kpi-sub-stat">' + escapeHtml(cfg.aiSub) + '</div>' +
            '<div class="kpi-bar-track" aria-hidden="true">' +
              '<div class="kpi-bar-fill kpi-bar-ai" style="width:' + aiPct.toFixed(1) + '%"></div>' +
            '</div>' +
            '<div class="kpi-denom-line">' + escapeHtml(cfg.aiDenom) + '</div>' +
          '</div>' +
          '<div class="kpi-metric-col">' +
            '<span class="kpi-group-tag kpi-group-nonai">Non-AI</span>' +
            '<div class="kpi-hero-num">' + escapeHtml(cfg.nonAiDisplay) + '</div>' +
            '<div class="kpi-sub-stat">' + escapeHtml(cfg.nonAiSub) + '</div>' +
            '<div class="kpi-bar-track" aria-hidden="true">' +
              '<div class="kpi-bar-fill kpi-bar-nonai" style="width:' + nonAiPct.toFixed(1) + '%"></div>' +
            '</div>' +
            '<div class="kpi-denom-line">' + escapeHtml(cfg.nonAiDenom) + '</div>' +
          '</div>' +
        '</div>' +
        (cfg.note ? '<p class="kpi-tile-foot">' + escapeHtml(cfg.note) + '</p>' : '') +
      '</article>'
    );
  }

  function buildStillWaiting24hTile(horizon, hasIncompatibleFilter) {
    var sw = horizon.stillWaiting24h;
    var ov = sw.overall;
    var ai = sw.ai;
    var nonAi = sw.nonAi;

    var tooltipText =
      'Fixed-horizon rate among intake-cohort changes created at least 24 elapsed hours before the confirmed UTC cutoff. ' +
      'Counts changes still unreviewed at 24h (missing review, review > 24h after creation, or review after cutoff). ' +
      'Exactly 24h counts as reviewed by the deadline. Reduces right-censoring bias compared with completed-review medians.';

    var headerHtml =
      '<div class="hero-card-header">' +
        '<div class="kpi-tile-title-wrap">' +
          '<h2>Still Waiting at 24 Hours</h2>' +
          '<button type="button" class="info-tip" id="toggle-24h-help-btn" title="' + escapeHtml(tooltipText) +
          '" aria-label="Explain Still Waiting at 24 Hours metric" aria-expanded="false" aria-controls="horizon-24h-help">?</button>' +
        '</div>' +
        '<span class="subtle-tag ' + (hasIncompatibleFilter ? 'callout-warn' : '') + '">' +
          (ov.awaitingCutoff
            ? 'Awaiting UTC cutoff'
            : (hasIncompatibleFilter
              ? 'Intake cohort · As of ' + escapeHtml(formatIsoShort(ov.cutoffMs))
              : 'As of ' + escapeHtml(formatIsoShort(ov.cutoffMs)))) +
        '</span>' +
      '</div>' +
      '<p id="horizon-24h-help" class="inline-help-note hidden">' + escapeHtml(tooltipText) + '</p>';

    if (ov.awaitingCutoff) {
      return (
        '<article class="hero-24h-card" aria-label="Still Waiting at 24 Hours">' +
          headerHtml +
          '<div class="kpi-awaiting-box">' +
            'Confirm the real UTC export cutoff timestamp in the bar above to compute 24-hour fixed-horizon rates. ' +
            'Review Queue Lens does not guess the cutoff from the last observed review.' +
          '</div>' +
        '</article>'
      );
    }

    var ovPctW = ov.rate !== null ? Math.min(100, ov.rate * 100) : 0;
    var ovDisplay = ov.eligibleCount > 0 ? formatPercent(ov.rate) : 'No data';
    var ovRatio = ov.eligibleCount > 0
      ? (ov.waitingCount + ' / ' + ov.eligibleCount + ' still waiting')
      : '0 eligible (≥24h follow-up)';

    function renderSplitCol(label, groupClass, barClass, stat) {
      var pctW = stat.rate !== null ? Math.min(100, stat.rate * 100) : 0;
      var displayVal = stat.eligibleCount > 0 ? formatPercent(stat.rate) : 'No data';
      var ratioStr = stat.eligibleCount > 0
        ? (stat.waitingCount + ' / ' + stat.eligibleCount + ' waiting')
        : '0 eligible';
      return (
        '<div class="hero-split-item">' +
          '<span class="kpi-group-tag ' + groupClass + '">' + escapeHtml(label) + '</span>' +
          '<div class="hero-split-num">' + escapeHtml(displayVal) + '</div>' +
          '<div class="hero-split-ratio">' + escapeHtml(ratioStr) + '</div>' +
          '<div class="kpi-bar-track" aria-hidden="true">' +
            '<div class="kpi-bar-fill ' + barClass + '" style="width:' + pctW.toFixed(1) + '%"></div>' +
          '</div>' +
          '<div class="kpi-denom-line">' + stat.eligibleCount + ' eligible · ' + stat.excludedCount + ' excluded</div>' +
        '</div>'
      );
    }

    var exclReasons = [];
    if (ov.insufficientFollowUpCount > 0) exclReasons.push(ov.insufficientFollowUpCount + ' recent (<24h follow-up)');
    if (ov.missingCreatedAtCount > 0) exclReasons.push(ov.missingCreatedAtCount + ' missing created_at');
    if (ov.invalidTimestampOrderCount > 0) exclReasons.push(ov.invalidTimestampOrderCount + ' invalid order');
    if (ov.createdAfterCutoffCount > 0) exclReasons.push(ov.createdAfterCutoffCount + ' created after cutoff');
    var exclText = 'Excluded: ' + ov.excludedCount +
      (exclReasons.length > 0 ? ' (' + exclReasons.join(', ') + ')' : ' (none)');
    var afterNote = ov.reviewAfterCutoffCount > 0
      ? ' · ' + ov.reviewAfterCutoffCount + ' after-cutoff review(s) treated as open'
      : '';
    var unkNote = horizon.counts.unknownAi > 0
      ? ' · ' + horizon.counts.unknownAi + ' unknown-AI in Overall only'
      : '';

    return (
      '<article class="hero-24h-card" aria-label="Still Waiting at 24 Hours">' +
        headerHtml +
        '<div class="hero-24h-body">' +
          '<div class="hero-overall-block">' +
            '<span class="kpi-group-tag kpi-group-overall">Overall Intake Cohort</span>' +
            '<div class="hero-overall-num kpi-hero-num">' + escapeHtml(ovDisplay) + '</div>' +
            '<div class="hero-overall-ratio">' + escapeHtml(ovRatio) + '</div>' +
            '<div class="kpi-bar-track" aria-hidden="true">' +
              '<div class="kpi-bar-fill kpi-bar-overall" style="width:' + ovPctW.toFixed(1) + '%"></div>' +
            '</div>' +
            '<span class="hero-overall-meta">Eligible: created &ge; 24h before cutoff (exact 24h counts as reviewed)</span>' +
          '</div>' +
          '<div class="hero-split-cols">' +
            renderSplitCol('AI-Assisted', 'kpi-group-ai', 'kpi-bar-ai', ai) +
            renderSplitCol('Non-AI', 'kpi-group-nonai', 'kpi-bar-nonai', nonAi) +
          '</div>' +
        '</div>' +
        '<div class="hero-24h-foot">' +
          '<span>' + escapeHtml(exclText + afterNote + unkNote) + '</span>' +
          '<span>Descriptive only · non-causal</span>' +
        '</div>' +
      '</article>'
    );
  }

  function renderBacklogSection(backlog, cohortTotal, hasIncompatibleFilter) {
    el.backlogCohortTag.textContent = hasIncompatibleFilter
      ? 'Intake cohort (n=' + cohortTotal + '; ignores status/rev filter)'
      : 'Intake cohort · n=' + cohortTotal;
    el.backlogCohortTag.classList.toggle('callout-warn', hasIncompatibleFilter);

    if (backlog.awaitingCutoff) {
      el.backlogStats.innerHTML =
        '<div class="backlog-kv" style="grid-column:1/-1;">' +
          '<span class="backlog-kv-label">Open Queue</span>' +
          '<span class="backlog-kv-val">Awaiting cutoff</span>' +
          '<span class="backlog-kv-sub">Confirm UTC cutoff above to inspect pending age</span>' +
        '</div>';
      el.backlogAgeChart.innerHTML =
        '<div class="empty-inline">Confirm a UTC observation cutoff timestamp above to render pending backlog age buckets.</div>';
      el.backlogFooter.textContent = '';
      return;
    }

    var medAge = backlog.pendingCount > 0 ? formatWaitHours(backlog.medianAgeMinutes) : '—';
    var maxAge = backlog.pendingCount > 0 ? formatWaitHours(backlog.maxAgeMinutes) : '—';
    var splitText = backlog.aiPendingCount + ' AI · ' + backlog.nonAiPendingCount + ' Non-AI' +
      (backlog.unknownAiPendingCount > 0 ? ' · ' + backlog.unknownAiPendingCount + ' Unk' : '');
    var exclTotal = backlog.missingCreatedAtCount + backlog.invalidTimestampOrderCount + backlog.createdAfterCutoffCount;

    el.backlogStats.innerHTML =
      '<div class="backlog-kv">' +
        '<span class="backlog-kv-label">Pending Open</span>' +
        '<span class="backlog-kv-val">' + backlog.pendingCount + '</span>' +
        '<span class="backlog-kv-sub">' + escapeHtml(splitText) + '</span>' +
      '</div>' +
      '<div class="backlog-kv">' +
        '<span class="backlog-kv-label">Median Age</span>' +
        '<span class="backlog-kv-val">' + escapeHtml(medAge) + '</span>' +
        '<span class="backlog-kv-sub">' + (backlog.pendingCount >= 2 && backlog.q1AgeMinutes !== null
          ? 'IQR ' + escapeHtml(formatWaitHours(backlog.q1AgeMinutes)) + '–' + escapeHtml(formatWaitHours(backlog.q3AgeMinutes))
          : 'At UTC cutoff') + '</span>' +
      '</div>' +
      '<div class="backlog-kv">' +
        '<span class="backlog-kv-label">Oldest Open</span>' +
        '<span class="backlog-kv-val">' + escapeHtml(maxAge) + '</span>' +
        '<span class="backlog-kv-sub">' + (backlog.items.length > 0 ? escapeHtml(backlog.items[0].changeId) : 'None open') + '</span>' +
      '</div>';

    var rendered = Charts.renderBacklogAgeSvg(backlog);
    if (rendered.isEmpty) {
      el.backlogAgeChart.innerHTML = '<div class="empty-inline">' + escapeHtml(rendered.summaryText) + '</div>';
      el.backlogFooter.textContent = exclTotal > 0 ? 'Excluded: ' + exclTotal + ' (miss=' + backlog.missingCreatedAtCount + ', inv=' + backlog.invalidTimestampOrderCount + ', post=' + backlog.createdAfterCutoffCount + ')' : '';
    } else {
      el.backlogAgeChart.innerHTML = rendered.svg;
      el.backlogFooter.textContent =
        rendered.summaryText +
        (exclTotal > 0 ? ' · Excl: ' + exclTotal + ' (inv=' + backlog.invalidTimestampOrderCount + ', miss=' + backlog.missingCreatedAtCount + ', post=' + backlog.createdAfterCutoffCount + ')' : '') +
        (backlog.reviewAfterCutoffCount > 0 ? ' · ' + backlog.reviewAfterCutoffCount + ' post-cutoff review(s) open' : '');
    }
  }

  function renderScorecardGrid(sc) {
    var ai = sc.ai;
    var nonAi = sc.nonAi;

    var maxWait = Math.max(ai.wait.medianMinutes || 0, nonAi.wait.medianMinutes || 0, 1);
    var maxAuthor = Math.max(ai.authorEffort.median || 0, nonAi.authorEffort.median || 0, 1);
    var maxReview = Math.max(ai.reviewEffort.median || 0, nonAi.reviewEffort.median || 0, 1);

    function waitSub(w) {
      if (w.validCount === 0) return 'No valid waits';
      if (w.validCount >= 2 && w.q1Minutes !== null && w.q3Minutes !== null) {
        return 'IQR ' + formatWaitHours(w.q1Minutes) + '–' + formatWaitHours(w.q3Minutes);
      }
      return formatWaitDetail(w.medianMinutes);
    }

    function effortSub(eff) {
      if (eff.validCount === 0) return 'No valid values';
      if (eff.validCount >= 2 && eff.q1 !== null && eff.q3 !== null) {
        return 'IQR ' + Math.round(eff.q1) + '–' + Math.round(eff.q3) + 'm';
      }
      return '1 obs';
    }

    function rateSub(r, word) {
      if (r.validCount === 0) return 'No valid values';
      return r.trueCount + '/' + r.validCount + ' ' + word;
    }

    function concSub(c) {
      if (c.validCount === 0) return 'No valid first reviews';
      var s = 'Top ' + c.effectiveTopK + '/' + c.uniqueReviewers + ' rev';
      if (c.uniqueReviewers <= c.topK) s += ' (sat.)';
      return s;
    }

    var tiles = [
      buildKpiTile({
        title: 'Median First-Review Wait',
        unit: 'Hours',
        chartTab: 'wait',
        aiValue: ai.wait.medianMinutes,
        nonAiValue: nonAi.wait.medianMinutes,
        maxBar: maxWait,
        aiDisplay: formatWaitHours(ai.wait.medianMinutes),
        nonAiDisplay: formatWaitHours(nonAi.wait.medianMinutes),
        aiSub: waitSub(ai.wait),
        nonAiSub: waitSub(nonAi.wait),
        aiDenom: buildWaitDenomText(ai.wait),
        nonAiDenom: buildWaitDenomText(nonAi.wait),
        note: 'Calendar elapsed wait. Unreviewed & invalid-order rows excluded, never 0.'
      }),
      buildKpiTile({
        title: 'Median Author Effort',
        unit: 'Minutes',
        chartTab: 'authorEffort',
        aiValue: ai.authorEffort.median,
        nonAiValue: nonAi.authorEffort.median,
        maxBar: maxAuthor,
        aiDisplay: formatMinutes(ai.authorEffort.median),
        nonAiDisplay: formatMinutes(nonAi.authorEffort.median),
        aiSub: effortSub(ai.authorEffort),
        nonAiSub: effortSub(nonAi.authorEffort),
        aiDenom: 'n=' + ai.authorEffort.validCount + ' · miss=' + ai.authorEffort.missingCount,
        nonAiDenom: 'n=' + nonAi.authorEffort.validCount + ' · miss=' + nonAi.authorEffort.missingCount,
        note: 'Active author minutes reported before/during change preparation.'
      }),
      buildKpiTile({
        title: 'Median Reviewer Effort',
        unit: 'Minutes',
        chartTab: 'reviewEffort',
        aiValue: ai.reviewEffort.median,
        nonAiValue: nonAi.reviewEffort.median,
        maxBar: maxReview,
        aiDisplay: formatMinutes(ai.reviewEffort.median),
        nonAiDisplay: formatMinutes(nonAi.reviewEffort.median),
        aiSub: effortSub(ai.reviewEffort),
        nonAiSub: effortSub(nonAi.reviewEffort),
        aiDenom: 'n=' + ai.reviewEffort.validCount + ' · miss=' + ai.reviewEffort.missingCount,
        nonAiDenom: 'n=' + nonAi.reviewEffort.validCount + ' · miss=' + nonAi.reviewEffort.missingCount,
        note: 'Active human review minutes. Missing values excluded, never 0.'
      }),
      buildKpiTile({
        title: 'Accepted by Fixed Deadline',
        unit: '0–100%',
        aiValue: ai.acceptance.rate,
        nonAiValue: nonAi.acceptance.rate,
        maxBar: 1,
        aiDisplay: formatPercent(ai.acceptance.rate),
        nonAiDisplay: formatPercent(nonAi.acceptance.rate),
        aiSub: rateSub(ai.acceptance, 'accepted'),
        nonAiSub: rateSub(nonAi.acceptance, 'accepted'),
        aiDenom: 'n=' + ai.acceptance.validCount + ' · miss=' + ai.acceptance.missingCount,
        nonAiDenom: 'n=' + nonAi.acceptance.validCount + ' · miss=' + nonAi.acceptance.missingCount,
        note: 'Share meeting the stated fixed deadline among known outcomes.'
      }),
      buildKpiTile({
        title: 'Rework or Defect Rate',
        unit: '0–100%',
        aiValue: ai.rework.rate,
        nonAiValue: nonAi.rework.rate,
        maxBar: 1,
        aiDisplay: formatPercent(ai.rework.rate),
        nonAiDisplay: formatPercent(nonAi.rework.rate),
        aiSub: rateSub(ai.rework, 'flagged'),
        nonAiSub: rateSub(nonAi.rework, 'flagged'),
        aiDenom: 'n=' + ai.rework.validCount + ' · miss=' + ai.rework.missingCount,
        nonAiDenom: 'n=' + nonAi.rework.validCount + ' · miss=' + nonAi.rework.missingCount,
        note: 'Share with recorded rework or defect in the fixed follow-up window.'
      }),
      buildKpiTile({
        title: 'Within-Group Top-' + state.topK + ' Share',
        unit: '0–100%',
        aiValue: ai.concentration.topKShare,
        nonAiValue: nonAi.concentration.topKShare,
        maxBar: 1,
        aiDisplay: formatPercent(ai.concentration.topKShare),
        nonAiDisplay: formatPercent(nonAi.concentration.topKShare),
        aiSub: concSub(ai.concentration),
        nonAiSub: concSub(nonAi.concentration),
        aiDenom: buildConcentrationDenomText(ai.concentration),
        nonAiDenom: buildConcentrationDenomText(nonAi.concentration),
        note: 'Computed separately per group (may be different reviewers); see shared load below.'
      })
    ];

    el.scorecardGrid.innerHTML = tiles.join('');
  }

  function renderDistributionExplorer(records) {
    var tabs = document.querySelectorAll('.seg-tab[data-chart-tab]');
    for (var i = 0; i < tabs.length; i++) {
      var isAct = tabs[i].getAttribute('data-chart-tab') === state.activeChartTab;
      tabs[i].classList.toggle('is-active', isAct);
      tabs[i].setAttribute('aria-selected', isAct ? 'true' : 'false');
    }

    var rendered;
    if (state.activeChartTab === 'scatter') {
      rendered = Charts.renderScatterSvg(Charts.prepareScatterData(records), state.selectedChangeId);
    } else {
      rendered = Charts.renderDistributionSvg(
        Charts.prepareDistributionData(records, state.activeChartTab),
        state.selectedChangeId
      );
    }

    if (rendered.isEmpty) {
      el.distributionChart.innerHTML = '<div class="empty-inline">' + escapeHtml(rendered.summaryText) + '</div>';
      el.distributionFooter.textContent = '';
    } else {
      el.distributionChart.innerHTML = rendered.svg;
      el.distributionFooter.textContent = rendered.summaryText;
    }
  }

  function renderInspector(record, isLocked) {
    if (!record) {
      el.selectionInspector.classList.remove('has-selection');
      el.selectionInspector.innerHTML =
        '<span class="inspector-placeholder">Hover or click any plotted change (or table row) to inspect timestamps, wait duration, effort split, and outcomes.</span>';
      return;
    }

    var aiBadge = record.aiAssisted === true
      ? '<span class="badge badge-ai">AI-Assisted</span>'
      : (record.aiAssisted === false
        ? '<span class="badge badge-nonai">Non-AI</span>'
        : '<span class="badge badge-unknown">Unknown AI</span>');

    var waitStr;
    if (record.timestampOrderInvalid) {
      waitStr = '<span class="badge badge-danger">Invalid order</span>';
    } else if (record.firstReviewAtMs === null) {
      waitStr = '<span class="badge badge-warn">Unreviewed</span>';
    } else if (record.createdAtMs === null) {
      waitStr = 'Missing created_at';
    } else {
      waitStr = escapeHtml(formatWaitHours(record.waitMinutes)) + ' (' + escapeHtml(formatWaitDetail(record.waitMinutes)) + ')';
    }

    var actionsHtml = '';
    if (isLocked) {
      if (record.reviewerId) {
        var alreadyFiltered =
          state.filters.reviewerFilter.mode === 'exact' &&
          state.filters.reviewerFilter.value === record.reviewerId;
        actionsHtml +=
          '<button type="button" class="btn btn-secondary btn-xs" data-inspector-reviewer="' +
          escapeHtml(record.reviewerId) + '">' +
          (alreadyFiltered ? 'Clear reviewer filter' : 'Filter to ' + escapeHtml(record.reviewerId)) +
          '</button>';
      }
      actionsHtml += '<button type="button" class="btn btn-ghost btn-xs" id="clear-selection-btn">Clear</button>';
    }

    var effortSplitHtml = '';
    if (
      record.authorEffortMinutes !== null &&
      record.reviewEffortMinutes !== null &&
      (record.authorEffortMinutes + record.reviewEffortMinutes) > 0
    ) {
      var totalEff = record.authorEffortMinutes + record.reviewEffortMinutes;
      var authorPct = (record.authorEffortMinutes / totalEff) * 100;
      var reviewPct = 100 - authorPct;
      effortSplitHtml =
        '<div class="inspector-effort-split">' +
          '<span>Effort split</span>' +
          '<div class="effort-split-track" aria-hidden="true">' +
            '<div class="effort-seg-author" style="width:' + authorPct.toFixed(1) + '%"></div>' +
            '<div class="effort-seg-review" style="width:' + reviewPct.toFixed(1) + '%"></div>' +
          '</div>' +
          '<span>Author ' + Math.round(authorPct) + '% · Review ' + Math.round(reviewPct) + '%</span>' +
        '</div>';
    }

    el.selectionInspector.classList.toggle('has-selection', Boolean(isLocked));
    el.selectionInspector.innerHTML =
      '<div class="inspector-top-row">' +
        '<div class="inspector-id-group">' +
          '<code class="inspector-id-code">' + escapeHtml(record.changeId) + '</code>' +
          aiBadge +
          (isLocked ? '<span class="muted-text">Selected · Esc to clear</span>' : '<span class="muted-text">Preview · Click to lock</span>') +
        '</div>' +
        (actionsHtml ? '<div class="inspector-actions">' + actionsHtml + '</div>' : '') +
      '</div>' +
      '<div class="inspector-metrics-grid">' +
        '<div class="insp-cell"><span class="insp-lbl">First-Review Wait</span><span class="insp-val">' + waitStr + '</span></div>' +
        '<div class="insp-cell"><span class="insp-lbl">Created (UTC)</span><span class="insp-val">' + escapeHtml(formatIsoShort(record.createdAtMs) || 'Missing') + '</span></div>' +
        '<div class="insp-cell"><span class="insp-lbl">Reviewer</span><span class="insp-val">' + escapeHtml(record.reviewerId || 'Missing') + '</span></div>' +
        '<div class="insp-cell"><span class="insp-lbl">Author / Review</span><span class="insp-val">' + escapeHtml(formatMinutes(record.authorEffortMinutes)) + ' / ' + escapeHtml(formatMinutes(record.reviewEffortMinutes)) + '</span></div>' +
        '<div class="insp-cell"><span class="insp-lbl">Deadline / Rework</span><span class="insp-val">' +
          (record.acceptedByDeadline === null ? 'Miss' : (record.acceptedByDeadline ? 'Yes' : 'No')) + ' / ' +
          (record.reworkOrDefect === null ? 'Miss' : (record.reworkOrDefect ? 'Yes' : 'No')) +
        '</span></div>' +
      '</div>' +
      effortSplitHtml;
  }

  function renderConcentrationSection(conc) {
    var topKBtns = document.querySelectorAll('.seg-tab[data-topk]');
    for (var i = 0; i < topKBtns.length; i++) {
      var isAct = parseInt(topKBtns[i].getAttribute('data-topk'), 10) === state.topK;
      topKBtns[i].classList.toggle('is-active', isAct);
      topKBtns[i].setAttribute('aria-pressed', isAct ? 'true' : 'false');
    }

    var excludedReasons = [];
    if (conc.unreviewedCount > 0) {
      var uText = conc.unreviewedCount + ' unrev';
      if (conc.preassignedUnreviewedCount > 0) uText += ' (' + conc.preassignedUnreviewedCount + ' pre)';
      excludedReasons.push(uText);
    }
    if (conc.invalidTimestampOrderCount > 0) excludedReasons.push(conc.invalidTimestampOrderCount + ' invalid');
    if (conc.reviewedMissingReviewerCount > 0) excludedReasons.push(conc.reviewedMissingReviewerCount + ' no rev');
    var excludedMeta = 'excl=' + conc.missingCount +
      (excludedReasons.length > 0 ? ' (' + excludedReasons.join(', ') + ')' : '');

    el.concentrationGauge.innerHTML =
      Charts.renderConcentrationGaugeSvg(conc) +
      '<span class="conc-stat-meta" style="text-align:center;margin-top:2px;">' +
        (conc.validCount > 0
          ? escapeHtml(conc.effectiveTopK + ' of ' + conc.uniqueReviewers + ' rev' + (conc.uniqueReviewers <= conc.topK ? ' (sat.)' : ''))
          : 'No valid') +
      '</span>';

    el.concentrationSummary.innerHTML =
      '<div class="conc-stat">' +
        '<div class="conc-stat-label">Top-1 Reviewer</div>' +
        '<div class="conc-stat-value">' + escapeHtml(formatPercent(conc.top1Share)) + '</div>' +
        '<div class="conc-stat-meta">' +
          (conc.breakdown.length > 0
            ? escapeHtml(conc.breakdown[0].reviewerId) + ' (' + conc.breakdown[0].count + ')'
            : '—') +
        '</div>' +
      '</div>' +
      '<div class="conc-stat">' +
        '<div class="conc-stat-label">Top 20% Share</div>' +
        '<div class="conc-stat-value">' + escapeHtml(formatPercent(conc.top20PctShare)) + '</div>' +
        '<div class="conc-stat-meta">' +
          (conc.validCount > 0
            ? 'Top ' + conc.top20PctCount + ' reviewer' + (conc.top20PctCount === 1 ? '' : 's')
            : '—') +
        '</div>' +
      '</div>' +
      '<div class="conc-stat">' +
        '<div class="conc-stat-label">Valid Reviews</div>' +
        '<div class="conc-stat-value">n = ' + conc.validCount + '</div>' +
        '<div class="conc-stat-meta">' + escapeHtml(excludedMeta) + '</div>' +
      '</div>';

    var activeRev = state.filters.reviewerFilter.mode === 'exact'
      ? state.filters.reviewerFilter.value
      : null;
    var rendered = Charts.renderConcentrationSvg(conc, activeRev);

    if (rendered.isEmpty) {
      el.reviewerChart.innerHTML =
        '<div class="empty-inline">No valid first reviews in the current filter (requires recorded <code>first_review_at</code>, valid timestamp order, and <code>reviewer_id</code>).</div>';
    } else {
      el.reviewerChart.innerHTML = rendered.svg;
    }
  }

  function renderTimelineSection(records) {
    var modeTabs = document.querySelectorAll('.seg-tab[data-timeline-mode]');
    for (var i = 0; i < modeTabs.length; i++) {
      var isAct = modeTabs[i].getAttribute('data-timeline-mode') === state.timelineMode;
      modeTabs[i].classList.toggle('is-active', isAct);
      modeTabs[i].setAttribute('aria-selected', isAct ? 'true' : 'false');
    }

    var rendered;
    if (state.timelineMode === 'waitSeries') {
      el.timelineSubtitle.textContent =
        'Valid first-review wait times plotted chronologically by UTC creation time with AI & Non-AI median reference lines. Click any point to inspect.';
      rendered = Charts.renderWaitSeriesSvg(
        Charts.prepareWaitSeriesData(records),
        state.selectedChangeId
      );
    } else {
      el.timelineSubtitle.textContent =
        'Changes created per UTC day, stacked by AI label. Click any day column to filter the dashboard to that date.';
      var activeDate = (state.filters.createdFrom && state.filters.createdFrom === state.filters.createdTo)
        ? state.filters.createdFrom
        : null;
      rendered = Charts.renderTimelineSvg(Charts.prepareDailyTimelineData(records), activeDate);
    }

    if (rendered.isEmpty) {
      el.timelineChart.innerHTML = '<div class="empty-inline">' + escapeHtml(rendered.summaryText) + '</div>';
      el.timelineFooter.textContent = '';
    } else {
      el.timelineChart.innerHTML = rendered.svg;
      el.timelineFooter.textContent = rendered.summaryText;
    }
  }

  function sortRecords(records) {
    var field = state.sortField;
    var dir = state.sortDir === 'asc' ? 1 : -1;

    return records.slice().sort(function (a, b) {
      var av = a[field];
      var bv = b[field];
      var aMissing = av === null || av === undefined;
      var bMissing = bv === null || bv === undefined;
      if (aMissing && bMissing) return a.changeId.localeCompare(b.changeId);
      if (aMissing) return 1;
      if (bMissing) return -1;

      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv) * dir;
      }
      if (typeof av === 'boolean' && typeof bv === 'boolean') {
        return ((av === bv) ? 0 : av ? -1 : 1) * dir;
      }
      return (av - bv) * dir;
    });
  }

  function updateSortHeaders() {
    var buttons = document.querySelectorAll('.sort-btn');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var field = btn.getAttribute('data-sort');
      var th = btn.parentElement;
      var ind = btn.querySelector('.sort-ind');
      if (field === state.sortField) {
        th.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
        if (ind) ind.textContent = state.sortDir === 'asc' ? '▲' : '▼';
      } else {
        th.setAttribute('aria-sort', 'none');
        if (ind) ind.textContent = '';
      }
    }
  }

  function renderTable(records) {
    updateSortHeaders();
    var sorted = sortRecords(records);

    var maxValidWait = 0;
    for (var m = 0; m < records.length; m++) {
      if (!records[m].timestampOrderInvalid && records[m].waitMinutes !== null && records[m].waitMinutes > maxValidWait) {
        maxValidWait = records[m].waitMinutes;
      }
    }

    var totalRows = sorted.length;
    var totalPages = Math.max(1, Math.ceil(totalRows / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    var startIdx = (state.page - 1) * state.pageSize;
    var endIdx = Math.min(totalRows, startIdx + state.pageSize);
    var visible = sorted.slice(startIdx, endIdx);

    el.tableShowingLabel.textContent =
      'Showing ' + (totalRows === 0 ? 0 : startIdx + 1) + '–' + endIdx + ' of ' + totalRows +
      ' row' + (totalRows === 1 ? '' : 's');
    el.tablePageIndicator.textContent = 'Page ' + state.page + ' of ' + totalPages;
    el.tablePrevBtn.disabled = state.page <= 1;
    el.tableNextBtn.disabled = state.page >= totalPages;

    var html = visible.map(function (r) {
      var aiBadge;
      var barClass;
      if (r.aiAssisted === true) {
        aiBadge = '<span class="badge badge-ai">AI-Assisted</span>';
        barClass = 'mini-wait-ai';
      } else if (r.aiAssisted === false) {
        aiBadge = '<span class="badge badge-nonai">Non-AI</span>';
        barClass = 'mini-wait-nonai';
      } else {
        aiBadge = '<span class="badge badge-unknown">Unknown</span>';
        barClass = 'mini-wait-unknown';
      }

      var waitCell;
      if (r.timestampOrderInvalid) {
        waitCell = '<span class="badge badge-danger" title="first_review_at is earlier than created_at">Invalid order</span>';
      } else if (r.firstReviewAtMs === null) {
        waitCell = '<span class="badge badge-warn">Unreviewed</span>';
      } else if (r.createdAtMs === null) {
        waitCell = '<span class="missing-cell">Missing created_at</span>';
      } else {
        var waitPct = maxValidWait > 0 ? Math.min(100, (r.waitMinutes / maxValidWait) * 100) : 0;
        waitCell =
          '<span class="wait-cell-wrap" title="' + escapeHtml(formatWaitDetail(r.waitMinutes)) + '">' +
            '<span class="mini-wait-track" aria-hidden="true">' +
              '<span class="mini-wait-fill ' + barClass + '" style="width:' + waitPct.toFixed(1) + '%"></span>' +
            '</span>' +
            '<span class="num-cell">' + escapeHtml(formatWaitHours(r.waitMinutes)) + '</span>' +
          '</span>';
      }

      var createdStr = formatIsoShort(r.createdAtMs);
      var createdCell = createdStr
        ? '<span class="num-cell">' + escapeHtml(createdStr) + '</span>'
        : '<span class="missing-cell">Missing</span>';

      var reviewerCell = r.reviewerId
        ? '<code>' + escapeHtml(r.reviewerId) + '</code>'
        : '<span class="missing-cell">Missing</span>';

      var authorCell = r.authorEffortMinutes !== null
        ? '<span class="num-cell">' + escapeHtml(formatMinutes(r.authorEffortMinutes)) + '</span>'
        : '<span class="missing-cell">Missing</span>';

      var reviewCell = r.reviewEffortMinutes !== null
        ? '<span class="num-cell">' + escapeHtml(formatMinutes(r.reviewEffortMinutes)) + '</span>'
        : '<span class="missing-cell">Missing</span>';

      var acceptedCell = r.acceptedByDeadline === null
        ? '<span class="missing-cell">Missing</span>'
        : (r.acceptedByDeadline ? 'Yes' : 'No');

      var reworkCell = r.reworkOrDefect === null
        ? '<span class="missing-cell">Missing</span>'
        : (r.reworkOrDefect ? '<span class="badge badge-warn">Yes</span>' : 'No');

      var rowClasses = [];
      if (r.timestampOrderInvalid) rowClasses.push('row-flagged');
      if (state.selectedChangeId === r.changeId) rowClasses.push('row-selected');

      return (
        '<tr class="' + rowClasses.join(' ') + '" tabindex="0" data-row-change-id="' + escapeHtml(r.changeId) + '">' +
          '<td><code>' + escapeHtml(r.changeId) + '</code></td>' +
          '<td>' + aiBadge + '</td>' +
          '<td>' + createdCell + '</td>' +
          '<td>' + waitCell + '</td>' +
          '<td>' + reviewerCell + '</td>' +
          '<td>' + authorCell + '</td>' +
          '<td>' + reviewCell + '</td>' +
          '<td>' + acceptedCell + '</td>' +
          '<td>' + reworkCell + '</td>' +
        '</tr>'
      );
    });

    el.changesTbody.innerHTML = html.join('');
  }

  function toggleReviewerCrossFilter(reviewerId) {
    if (!reviewerId) return;
    if (
      state.filters.reviewerFilter.mode === 'exact' &&
      state.filters.reviewerFilter.value === reviewerId
    ) {
      state.filters.reviewerFilter = { mode: 'all', value: null };
    } else {
      state.filters.reviewerFilter = { mode: 'exact', value: reviewerId };
    }
    renderAll();
  }

  function toggleDateCrossFilter(dateStr) {
    if (!dateStr) return;
    if (state.filters.createdFrom === dateStr && state.filters.createdTo === dateStr) {
      state.filters.createdFrom = '';
      state.filters.createdTo = '';
    } else {
      state.filters.createdFrom = dateStr;
      state.filters.createdTo = dateStr;
    }
    renderAll();
  }

  function selectChange(changeId) {
    if (!changeId) return;
    state.selectedChangeId = (state.selectedChangeId === changeId) ? null : changeId;
    if (state.selectedChangeId) {
      var sorted = sortRecords(state.filteredRecords);
      for (var i = 0; i < sorted.length; i++) {
        if (sorted[i].changeId === state.selectedChangeId) {
          state.page = Math.floor(i / state.pageSize) + 1;
          break;
        }
      }
    }
    renderDistributionExplorer(state.filteredRecords);
    renderTimelineSection(state.filteredRecords);
    renderInspector(findRecordById(state.selectedChangeId), Boolean(state.selectedChangeId));
    renderTable(state.filteredRecords);
  }

  function handleFileObject(file) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type && file.type.indexOf('csv') === -1 && file.type !== 'text/plain') {
      renderValidationErrors([
        'Unsupported file type "' + file.name + '". Please upload a local .csv file.'
      ]);
      return;
    }

    if (typeof file.size === 'number' && file.size > Parser.MAX_FILE_BYTES) {
      var mb = (file.size / (1024 * 1024)).toFixed(2);
      var maxMb = (Parser.MAX_FILE_BYTES / (1024 * 1024)).toFixed(0);
      renderValidationErrors([
        'CSV file "' + file.name + '" is ' + mb + ' MiB, exceeding the ' + maxMb +
        ' MiB client-side limit. Export a smaller time window and try again.'
      ]);
      return;
    }

    // Cancel any in-flight async FileReader and stamp a monotonic token so stale reads cannot overwrite newer uploads or reset
    cancelPendingFileRead();
    var myToken = state.uploadToken;
    var reader = new FileReader();
    state.activeFileReader = reader;

    reader.onload = function (evt) {
      if (myToken !== state.uploadToken) return; // Stale read superseded by a later upload or reset
      state.activeFileReader = null;
      var text = String(evt.target.result || '');
      loadCsvText(text, {
        isSynthetic: false,
        label: file.name,
        statusMessage: 'Loaded "' + file.name + '" locally in browser. Confirm the UTC export cutoff to compute 24h & backlog metrics.'
      });
    };
    reader.onerror = function () {
      if (myToken !== state.uploadToken) return;
      state.activeFileReader = null;
      renderValidationErrors(['Could not read the selected file from disk.']);
    };
    reader.onabort = function () {
      if (state.activeFileReader === reader) {
        state.activeFileReader = null;
      }
    };
    reader.readAsText(file);
  }

  function bindPointInteractions(containerEl) {
    containerEl.addEventListener('mouseover', function (e) {
      var pt = e.target.closest('.viz-point[data-change-id]');
      if (pt) renderInspector(findRecordById(pt.getAttribute('data-change-id')), false);
    });
    containerEl.addEventListener('mouseout', function (e) {
      if (e.target.closest('.viz-point[data-change-id]')) {
        renderInspector(findRecordById(state.selectedChangeId), Boolean(state.selectedChangeId));
      }
    });
    containerEl.addEventListener('focusin', function (e) {
      var pt = e.target.closest('.viz-point[data-change-id]');
      if (pt) renderInspector(findRecordById(pt.getAttribute('data-change-id')), false);
    });
    containerEl.addEventListener('click', function (e) {
      var pt = e.target.closest('.viz-point[data-change-id]');
      if (pt) selectChange(pt.getAttribute('data-change-id'));
    });
    containerEl.addEventListener('keydown', function (e) {
      var pt = e.target.closest('.viz-point[data-change-id]');
      if (pt && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        selectChange(pt.getAttribute('data-change-id'));
      }
    });
  }

  function bindEvents() {
    el.fileInput.addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      handleFileObject(file);
      el.fileInput.value = '';
    });

    el.uploadTrigger.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        el.fileInput.click();
      }
    });

    el.toggleDataDrawerBtn.addEventListener('click', function () {
      var isHidden = el.dataDrawer.classList.contains('hidden');
      setDrawerOpen(el.dataDrawer, el.toggleDataDrawerBtn, isHidden);
    });

    el.closeDataDrawerBtn.addEventListener('click', function () {
      setDrawerOpen(el.dataDrawer, el.toggleDataDrawerBtn, false);
    });

    el.demoOpenGuideBtn.addEventListener('click', function () {
      setDrawerOpen(el.dataDrawer, el.toggleDataDrawerBtn, true);
      el.dropzone.focus();
    });

    el.toggleFiltersBtn.addEventListener('click', function () {
      var isHidden = el.advancedFilters.classList.contains('hidden');
      setDrawerOpen(el.advancedFilters, el.toggleFiltersBtn, isHidden);
    });

    el.jumpToLimitsLink.addEventListener('click', function () {
      if (el.limitsDetails) el.limitsDetails.open = true;
    });

    el.dropzone.addEventListener('click', function () { el.fileInput.click(); });
    el.dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        el.fileInput.click();
      }
    });
    el.dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      el.dropzone.classList.add('drag-over');
    });
    el.dropzone.addEventListener('dragleave', function () {
      el.dropzone.classList.remove('drag-over');
    });
    el.dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      el.dropzone.classList.remove('drag-over');
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      handleFileObject(file);
    });

    // Global drag-and-drop overlay
    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) {
      if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.indexOf('Files') !== -1) {
        dragDepth++;
        el.globalDropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragover', function (e) {
      if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.indexOf('Files') !== -1) {
        e.preventDefault();
      }
    });
    window.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) el.globalDropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', function (e) {
      dragDepth = 0;
      el.globalDropOverlay.classList.add('hidden');
      if (e.target && el.dropzone.contains(e.target)) return;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        handleFileObject(e.dataTransfer.files[0]);
      }
    });

    // Reset & Download
    function onResetToSynthetic() {
      cancelPendingFileRead();
      loadCsvText(SampleData.SYNTHETIC_CSV, {
        isSynthetic: true,
        label: SampleData.SYNTHETIC_METADATA.name,
        statusMessage: 'Reset to synthetic example dataset.'
      });
    }
    el.resetSampleBtn.addEventListener('click', onResetToSynthetic);
    el.drawerResetBtn.addEventListener('click', onResetToSynthetic);
    el.downloadSampleBtn.addEventListener('click', downloadSampleCsv);
    el.demoDownloadBtn.addEventListener('click', downloadSampleCsv);

    // Explicit UTC Observation Cutoff controls
    function applyCutoffFromInput() {
      var ms = parseDatetimeLocalAsUtc(el.cutoffInput.value);
      if (ms === null) {
        el.cutoffWarning.textContent = 'Enter a valid UTC date and time (YYYY-MM-DD HH:MM) before confirming.';
        el.cutoffWarning.classList.remove('hidden');
        return;
      }
      state.cutoffMs = ms;
      state.cutoffConfirmed = true;
      renderAll();
    }
    el.cutoffApplyBtn.addEventListener('click', applyCutoffFromInput);
    el.cutoffInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCutoffFromInput();
      }
    });
    function onSetNowUtc() {
      var nowUtc = Date.now();
      el.cutoffInput.value = formatUtcForDatetimeLocal(nowUtc);
      state.cutoffMs = parseDatetimeLocalAsUtc(el.cutoffInput.value);
      state.cutoffConfirmed = true;
      renderAll();
    }
    el.cutoffNowBtn.addEventListener('click', onSetNowUtc);
    if (el.mobileCutoffNowBtn) {
      el.mobileCutoffNowBtn.addEventListener('click', onSetNowUtc);
    }

    // Quick status pills
    var quickPills = document.querySelectorAll('.pill-btn[data-quick-status]');
    for (var q = 0; q < quickPills.length; q++) {
      quickPills[q].addEventListener('click', function () {
        var mode = this.getAttribute('data-quick-status');
        if (mode === 'flagged') {
          state.filters.onlyFlagged = !state.filters.onlyFlagged;
          if (state.filters.onlyFlagged) {
            state.filters.hideFlagged = false;
            state.filters.reviewStatus = 'all';
          }
        } else {
          state.filters.onlyFlagged = false;
          state.filters.reviewStatus = mode;
        }
        renderAll();
      });
    }

    // Active filter chip removal
    el.activeChipsList.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-remove-chip]');
      if (!btn) return;
      var key = btn.getAttribute('data-remove-chip');
      if (key === 'search') state.filters.search = '';
      else if (key === 'dateRange') { state.filters.createdFrom = ''; state.filters.createdTo = ''; }
      else if (key === 'createdFrom') state.filters.createdFrom = '';
      else if (key === 'createdTo') state.filters.createdTo = '';
      else if (key === 'reviewStatus') state.filters.reviewStatus = 'all';
      else if (key === 'reviewer') state.filters.reviewerFilter = { mode: 'all', value: null };
      else if (key === 'hideFlagged') state.filters.hideFlagged = false;
      else if (key === 'onlyFlagged') state.filters.onlyFlagged = false;
      renderAll();
    });

    function onResetFilters() {
      resetFiltersState();
      renderAll();
    }
    el.clearAllFiltersBtn.addEventListener('click', onResetFilters);
    el.resetFiltersBtn.addEventListener('click', onResetFilters);
    el.emptyResetFiltersBtn.addEventListener('click', onResetFilters);
    if (el.secondaryResetFiltersBtn) {
      el.secondaryResetFiltersBtn.addEventListener('click', onResetFilters);
    }

    // Advanced filter inputs (debounced search to prevent UI jank on large datasets)
    var debouncedSearchRender = debounce(function () {
      state.page = 1;
      renderAll();
    }, 150);
    el.filterSearch.addEventListener('input', function () {
      state.filters.search = el.filterSearch.value;
      debouncedSearchRender();
    });
    el.filterFrom.addEventListener('change', function () {
      state.filters.createdFrom = el.filterFrom.value;
      state.page = 1;
      renderAll();
    });
    el.filterTo.addEventListener('change', function () {
      state.filters.createdTo = el.filterTo.value;
      state.page = 1;
      renderAll();
    });
    el.filterStatus.addEventListener('change', function () {
      state.filters.reviewStatus = el.filterStatus.value;
      state.filters.onlyFlagged = false;
      state.page = 1;
      renderAll();
    });
    el.filterReviewer.addEventListener('change', function () {
      var val = el.filterReviewer.value;
      if (val === 'mode:missing') {
        state.filters.reviewerFilter = { mode: 'missing', value: null };
      } else if (val.indexOf('exact:') === 0) {
        state.filters.reviewerFilter = { mode: 'exact', value: val.slice(6) };
      } else {
        state.filters.reviewerFilter = { mode: 'all', value: null };
      }
      state.page = 1;
      renderAll();
    });
    el.filterHideFlagged.addEventListener('change', function () {
      state.filters.hideFlagged = el.filterHideFlagged.checked;
      if (state.filters.hideFlagged) state.filters.onlyFlagged = false;
      state.page = 1;
      renderAll();
    });

    // Keyboard & click toggle for accessible 24h metric explanation note
    el.hero24hSlot.addEventListener('click', function (e) {
      var btn = e.target.closest('#toggle-24h-help-btn');
      if (!btn) return;
      var note = document.getElementById('horizon-24h-help');
      if (!note) return;
      var willShow = note.classList.contains('hidden');
      note.classList.toggle('hidden', !willShow);
      btn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
    });

    // KPI Bento Tile click -> switch Distribution Explorer tab
    function activateKpiTile(target) {
      var tile = target.closest('[data-focus-chart]');
      if (!tile) return;
      state.activeChartTab = tile.getAttribute('data-focus-chart');
      renderAll();
    }
    el.scorecardGrid.addEventListener('click', function (e) { activateKpiTile(e.target); });
    el.scorecardGrid.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        var tile = e.target.closest('[data-focus-chart]');
        if (tile) {
          e.preventDefault();
          activateKpiTile(tile);
        }
      }
    });

    // Distribution Explorer tabs
    var chartTabs = document.querySelectorAll('.seg-tab[data-chart-tab]');
    for (var c = 0; c < chartTabs.length; c++) {
      chartTabs[c].addEventListener('click', function () {
        state.activeChartTab = this.getAttribute('data-chart-tab');
        renderAll();
      });
    }

    // Bind point inspection to BOTH Distribution Explorer and Wait Over Time timeline!
    bindPointInteractions(el.distributionChart);
    bindPointInteractions(el.timelineChart);

    // Inspector actions
    el.selectionInspector.addEventListener('click', function (e) {
      var revBtn = e.target.closest('button[data-inspector-reviewer]');
      if (revBtn) {
        toggleReviewerCrossFilter(revBtn.getAttribute('data-inspector-reviewer'));
        return;
      }
      if (e.target.closest('#clear-selection-btn')) {
        state.selectedChangeId = null;
        renderDistributionExplorer(state.filteredRecords);
        renderTimelineSection(state.filteredRecords);
        renderInspector(null, false);
        renderTable(state.filteredRecords);
      }
    });

    // Top-K segmented selector
    var topKBtns = document.querySelectorAll('.seg-tab[data-topk]');
    for (var k = 0; k < topKBtns.length; k++) {
      topKBtns[k].addEventListener('click', function () {
        state.topK = parseInt(this.getAttribute('data-topk'), 10) || 2;
        renderAll();
      });
    }

    // Shared-Queue Reviewer cross-filter
    el.reviewerChart.addEventListener('click', function (e) {
      var row = e.target.closest('.viz-rev-row[data-reviewer-id]');
      if (row) toggleReviewerCrossFilter(row.getAttribute('data-reviewer-id'));
    });
    el.reviewerChart.addEventListener('keydown', function (e) {
      var row = e.target.closest('.viz-rev-row[data-reviewer-id]');
      if (row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        toggleReviewerCrossFilter(row.getAttribute('data-reviewer-id'));
      }
    });

    // Timeline mode tabs & daily intake cross-filter
    var timelineTabs = document.querySelectorAll('.seg-tab[data-timeline-mode]');
    for (var tm = 0; tm < timelineTabs.length; tm++) {
      timelineTabs[tm].addEventListener('click', function () {
        state.timelineMode = this.getAttribute('data-timeline-mode');
        renderTimelineSection(state.filteredRecords);
      });
    }

    el.timelineChart.addEventListener('click', function (e) {
      var bar = e.target.closest('.viz-day-bar[data-date]');
      if (bar) toggleDateCrossFilter(bar.getAttribute('data-date'));
    });
    el.timelineChart.addEventListener('keydown', function (e) {
      var bar = e.target.closest('.viz-day-bar[data-date]');
      if (bar && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        toggleDateCrossFilter(bar.getAttribute('data-date'));
      }
    });

    // Table row selection & progressive row toggle
    el.changesTbody.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-row-change-id]');
      if (tr) selectChange(tr.getAttribute('data-row-change-id'));
    });
    el.changesTbody.addEventListener('keydown', function (e) {
      var tr = e.target.closest('tr[data-row-change-id]');
      if (tr && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        selectChange(tr.getAttribute('data-row-change-id'));
      }
    });

    el.pageSizeSelect.addEventListener('change', function () {
      state.pageSize = parseInt(el.pageSizeSelect.value, 10) || 10;
      state.page = 1;
      renderTable(state.filteredRecords);
    });
    el.tablePrevBtn.addEventListener('click', function () {
      if (state.page > 1) {
        state.page--;
        renderTable(state.filteredRecords);
      }
    });
    el.tableNextBtn.addEventListener('click', function () {
      var totalPages = Math.max(1, Math.ceil(state.filteredRecords.length / state.pageSize));
      if (state.page < totalPages) {
        state.page++;
        renderTable(state.filteredRecords);
      }
    });

    var sortButtons = document.querySelectorAll('.sort-btn');
    for (var i = 0; i < sortButtons.length; i++) {
      sortButtons[i].addEventListener('click', function () {
        var field = this.getAttribute('data-sort');
        if (state.sortField === field) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortField = field;
          state.sortDir = 'asc';
        }
        renderTable(state.filteredRecords);
      });
    }

    // Escape closes drawers or clears locked selection
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!el.dataDrawer.classList.contains('hidden')) {
        setDrawerOpen(el.dataDrawer, el.toggleDataDrawerBtn, false);
      } else if (!el.advancedFilters.classList.contains('hidden')) {
        setDrawerOpen(el.advancedFilters, el.toggleFiltersBtn, false);
      } else if (state.selectedChangeId) {
        state.selectedChangeId = null;
        renderDistributionExplorer(state.filteredRecords);
        renderTimelineSection(state.filteredRecords);
        renderInspector(null, false);
        renderTable(state.filteredRecords);
      }
    });
  }

  if (el.syntheticDeadlineNote && SampleData.SYNTHETIC_METADATA.deadlineDefinition) {
    el.syntheticDeadlineNote.textContent = SampleData.SYNTHETIC_METADATA.deadlineDefinition;
  }
  bindEvents();
  loadCsvText(SampleData.SYNTHETIC_CSV, {
    isSynthetic: true,
    label: SampleData.SYNTHETIC_METADATA.name,
    statusMessage: ''
  });
})();
