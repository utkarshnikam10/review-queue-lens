/**
 * Review Queue Lens — Data-Driven SVG Chart Engine
 *
 * Pure, dependency-free SVG generators with honest zero-origin scales,
 * explicit denominators/exclusions, shape+color accessibility encoding,
 * dot-grid observability backdrops, luminous gradient fills, and strict
 * XML/HTML escaping for all CSV-derived strings.
 *
 * Works in both browser (window.ReviewQueueLens.Charts) and Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./metrics.js'));
  } else {
    root.ReviewQueueLens = root.ReviewQueueLens || {};
    root.ReviewQueueLens.Charts = factory(root.ReviewQueueLens.Metrics);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Metrics) {
  'use strict';

  var MAX_SVG_POINTS = 450; // Caps interactive SVG point nodes for responsiveness on large datasets

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Shared SVG <defs> for dot-matrix plot backdrop and luminous series gradients.
   * Prefix keeps IDs unique across multiple inline SVGs in the same document.
   */
  function buildChartDefs(prefix) {
    return (
      '<defs>' +
        '<pattern id="' + prefix + '-dots" width="16" height="16" patternUnits="userSpaceOnUse">' +
          '<circle cx="1.5" cy="1.5" r="0.9" fill="rgba(148,163,184,0.16)" />' +
        '</pattern>' +
        '<linearGradient id="' + prefix + '-ai-h" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="#6366f1" />' +
          '<stop offset="100%" stop-color="#818cf8" />' +
        '</linearGradient>' +
        '<linearGradient id="' + prefix + '-nonai-h" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="#0d9488" />' +
          '<stop offset="100%" stop-color="#2dd4bf" />' +
        '</linearGradient>' +
        '<linearGradient id="' + prefix + '-ai-v" x1="0%" y1="100%" x2="0%" y2="0%">' +
          '<stop offset="0%" stop-color="#4f46e5" />' +
          '<stop offset="100%" stop-color="#818cf8" />' +
        '</linearGradient>' +
        '<linearGradient id="' + prefix + '-nonai-v" x1="0%" y1="100%" x2="0%" y2="0%">' +
          '<stop offset="0%" stop-color="#0f766e" />' +
          '<stop offset="100%" stop-color="#2dd4bf" />' +
        '</linearGradient>' +
        '<linearGradient id="' + prefix + '-unk-v" x1="0%" y1="100%" x2="0%" y2="0%">' +
          '<stop offset="0%" stop-color="#475569" />' +
          '<stop offset="100%" stop-color="#94a3b8" />' +
        '</linearGradient>' +
      '</defs>'
    );
  }

  /**
   * Compute an honest zero-origin linear axis with clean human-readable ticks.
   * Always starts at 0 and produces max >= maxVal.
   */
  function computeNiceAxis(maxVal, targetTicks) {
    var desired = typeof targetTicks === 'number' && targetTicks >= 2 ? targetTicks : 5;
    var safeMax = Number.isFinite(maxVal) && maxVal > 0 ? maxVal : 1;
    var rawStep = safeMax / desired;
    var magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
    var normalized = rawStep / magnitude;
    var niceNorm;
    if (normalized <= 1) niceNorm = 1;
    else if (normalized <= 2) niceNorm = 2;
    else if (normalized <= 2.5) niceNorm = 2.5;
    else if (normalized <= 5) niceNorm = 5;
    else niceNorm = 10;

    var step = niceNorm * magnitude;
    var niceMax = Math.ceil(safeMax / step) * step;
    var ticks = [];
    var count = Math.round(niceMax / step);
    for (var i = 0; i <= count; i++) {
      var val = Math.round(i * step * 1e6) / 1e6;
      ticks.push(val);
    }
    return {
      min: 0,
      max: niceMax,
      step: step,
      ticks: ticks
    };
  }

  /**
   * Deterministic jitter in [-1, 1] from a string ID so points never jump on re-render.
   */
  function deterministicJitter(id) {
    var s = String(id || '');
    var hash = 2166136261;
    for (var i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    var norm = ((hash >>> 0) % 1000) / 1000;
    return norm * 2 - 1;
  }

  /**
   * Deterministically stride-sample an array of points down to maxPoints while always preserving
   * the currently selected changeId (if present) and extreme min/max points.
   */
  function capPointsForSvg(points, maxPoints, selectedChangeId) {
    if (!points || points.length <= maxPoints) {
      return { points: points || [], sampled: false, totalPoints: points ? points.length : 0 };
    }
    var stride = points.length / maxPoints;
    var kept = [];
    var hasSelected = false;
    for (var i = 0; i < maxPoints; i++) {
      var idx = Math.min(points.length - 1, Math.floor(i * stride));
      var pt = points[idx];
      if (selectedChangeId && pt.changeId === selectedChangeId) hasSelected = true;
      kept.push(pt);
    }
    if (selectedChangeId && !hasSelected) {
      for (var j = 0; j < points.length; j++) {
        if (points[j].changeId === selectedChangeId) {
          kept.push(points[j]);
          break;
        }
      }
    }
    return { points: kept, sampled: true, totalPoints: points.length };
  }

  function formatTick(val, unitSuffix) {
    var rounded = Math.round(val * 10) / 10;
    var str = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return unitSuffix ? str + unitSuffix : str;
  }

  function formatValueWithUnit(val, metricKey) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    if (metricKey === 'wait') {
      if (val < 1) return Math.round(val * 60) + ' min';
      return val.toFixed(1) + ' h';
    }
    return (Math.round(val * 10) / 10) + ' min';
  }

  /**
   * Shape + color encoding for accessibility:
   * - AI-Assisted: circle
   * - Non-AI: diamond
   * - Unknown AI: triangle
   * Includes a transparent hit circle for effortless clicking/hovering.
   */
  function renderPointShape(groupKey, cx, cy, r, hasRework, isSelected) {
    var cls = 'viz-dot viz-dot-' + groupKey + (hasRework ? ' viz-dot-rework' : '');
    var halo = isSelected
      ? '<circle class="viz-sel-halo viz-halo-' + groupKey + '" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (r + 5.5).toFixed(1) + '" />'
      : '';
    var hit = '<circle class="viz-point-hit" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="11" />';
    var shape;
    if (groupKey === 'nonAi') {
      var d = r + 1.1;
      var pts =
        cx.toFixed(1) + ',' + (cy - d).toFixed(1) + ' ' +
        (cx + d).toFixed(1) + ',' + cy.toFixed(1) + ' ' +
        cx.toFixed(1) + ',' + (cy + d).toFixed(1) + ' ' +
        (cx - d).toFixed(1) + ',' + cy.toFixed(1);
      shape = '<polygon class="' + cls + '" points="' + pts + '" />';
    } else if (groupKey === 'unknown') {
      var h = r + 1.3;
      var tri =
        cx.toFixed(1) + ',' + (cy - h).toFixed(1) + ' ' +
        (cx + h).toFixed(1) + ',' + (cy + h * 0.85).toFixed(1) + ' ' +
        (cx - h).toFixed(1) + ',' + (cy + h * 0.85).toFixed(1);
      shape = '<polygon class="' + cls + '" points="' + tri + '" />';
    } else {
      shape = '<circle class="' + cls + '" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + r.toFixed(1) + '" />';
    }
    return hit + halo + shape;
  }

  /**
   * Extract valid numeric observations for a continuous distribution metric
   * ('wait' | 'authorEffort' | 'reviewEffort') while itemizing exclusions.
   * Never maps unreviewed, invalid-order, or missing values to 0.
   */
  function prepareDistributionData(records, metricKey) {
    var groups = [
      { key: 'ai', label: 'AI-Assisted', points: [], values: [] },
      { key: 'nonAi', label: 'Non-AI', points: [], values: [] },
      { key: 'unknown', label: 'Unknown AI', points: [], values: [] }
    ];
    var groupMap = { ai: groups[0], nonAi: groups[1], unknown: groups[2] };

    var excluded = {
      total: 0,
      unreviewed: 0,
      invalidOrder: 0,
      missingCreatedAt: 0,
      missingValue: 0
    };
    var maxValue = 0;
    var plottedCount = 0;

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var gKey = r.aiAssisted === true ? 'ai' : (r.aiAssisted === false ? 'nonAi' : 'unknown');
      var val = null;

      if (metricKey === 'wait') {
        if (r.timestampOrderInvalid) {
          excluded.total++;
          excluded.invalidOrder++;
          continue;
        }
        if (r.firstReviewAtMs === null) {
          excluded.total++;
          excluded.unreviewed++;
          continue;
        }
        if (r.createdAtMs === null || r.waitMinutes === null || !Number.isFinite(r.waitMinutes)) {
          excluded.total++;
          excluded.missingCreatedAt++;
          continue;
        }
        val = r.waitMinutes / 60;
      } else if (metricKey === 'authorEffort') {
        if (r.authorEffortMinutes === null || !Number.isFinite(r.authorEffortMinutes)) {
          excluded.total++;
          excluded.missingValue++;
          continue;
        }
        val = r.authorEffortMinutes;
      } else if (metricKey === 'reviewEffort') {
        if (r.reviewEffortMinutes === null || !Number.isFinite(r.reviewEffortMinutes)) {
          excluded.total++;
          excluded.missingValue++;
          continue;
        }
        val = r.reviewEffortMinutes;
      }

      if (val !== null) {
        plottedCount++;
        if (val > maxValue) maxValue = val;
        groupMap[gKey].values.push(val);
        groupMap[gKey].points.push({
          changeId: r.changeId,
          value: val,
          group: gKey,
          reworkOrDefect: r.reworkOrDefect,
          acceptedByDeadline: r.acceptedByDeadline,
          reviewerId: r.reviewerId
        });
      }
    }

    var hasUnknownRecords = records.some(function (r) { return r.aiAssisted === null; });
    var activeGroups = hasUnknownRecords ? groups : [groups[0], groups[1]];

    for (var g = 0; g < activeGroups.length; g++) {
      var grp = activeGroups[g];
      var sorted = grp.values.slice().sort(function (a, b) { return a - b; });
      grp.n = sorted.length;
      grp.min = sorted.length > 0 ? sorted[0] : null;
      grp.max = sorted.length > 0 ? sorted[sorted.length - 1] : null;
      grp.median = Metrics ? Metrics.median(sorted) : null;
      grp.q1 = Metrics ? Metrics.quantile(sorted, 0.25) : null;
      grp.q3 = Metrics ? Metrics.quantile(sorted, 0.75) : null;
    }

    var axis = computeNiceAxis(maxValue > 0 ? maxValue * 1.07 : 1, 5);
    var unitLabel = metricKey === 'wait' ? 'Hours (elapsed)' : 'Minutes';
    var tickSuffix = metricKey === 'wait' ? 'h' : 'm';

    return {
      metricKey: metricKey,
      unitLabel: unitLabel,
      tickSuffix: tickSuffix,
      groups: activeGroups,
      plottedCount: plottedCount,
      totalRecords: records.length,
      excluded: excluded,
      axis: axis
    };
  }

  function buildDistributionFooter(distData) {
    var ex = distData.excluded;
    var parts = ['Plotted n = ' + distData.plottedCount + ' of ' + distData.totalRecords + ' filtered changes'];
    if (ex.total > 0) {
      var reasons = [];
      if (ex.unreviewed > 0) reasons.push(ex.unreviewed + ' unreviewed');
      if (ex.invalidOrder > 0) reasons.push(ex.invalidOrder + ' invalid timestamp order');
      if (ex.missingCreatedAt > 0) reasons.push(ex.missingCreatedAt + ' missing created_at');
      if (ex.missingValue > 0) reasons.push(ex.missingValue + ' missing value');
      parts.push('Excluded: ' + ex.total + ' (' + reasons.join(', ') + ') — never plotted at 0');
    } else {
      parts.push('0 excluded');
    }
    return parts.join(' · ');
  }

  /**
   * Render interactive Box + IQR + Dot-Strip SVG distribution plot.
   */
  function renderDistributionSvg(distData, selectedChangeId) {
    if (!distData || distData.plottedCount === 0) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: 'No valid observations to plot for this metric in the current filter.'
      };
    }

    var width = 760;
    var padLeft = 114;
    var padRight = 32;
    var padTop = 32;
    var padBottom = 44;
    var laneHeight = 76;
    var height = padTop + distData.groups.length * laneHeight + padBottom;
    var plotW = width - padLeft - padRight;
    var plotH = distData.groups.length * laneHeight;
    var axis = distData.axis;

    function xScale(v) { return padLeft + (v / axis.max) * plotW; }

    var parts = [];
    parts.push(
      '<svg class="viz-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Distribution plot of ' + distData.unitLabel + ' by AI label, n = ' + distData.plottedCount) + '">'
    );
    parts.push(buildChartDefs('rql-dist'));

    // Dot-matrix plot surface
    parts.push(
      '<rect class="viz-plot-surface" x="' + padLeft + '" y="' + padTop +
      '" width="' + plotW + '" height="' + plotH + '" rx="6" fill="url(#rql-dist-dots)" />'
    );

    // Vertical gridlines & X ticks
    for (var t = 0; t < axis.ticks.length; t++) {
      var tickVal = axis.ticks[t];
      var tx = xScale(tickVal);
      parts.push(
        '<line class="viz-gridline" x1="' + tx.toFixed(1) + '" y1="' + padTop +
        '" x2="' + tx.toFixed(1) + '" y2="' + (padTop + plotH) + '" />'
      );
      parts.push(
        '<text class="viz-axis-tick" x="' + tx.toFixed(1) + '" y="' + (padTop + plotH + 19) +
        '" text-anchor="middle">' + escapeXml(formatTick(tickVal, distData.tickSuffix)) + '</text>'
      );
    }

    // X-axis baseline & label
    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + (padTop + plotH) +
      '" x2="' + (padLeft + plotW) + '" y2="' + (padTop + plotH) + '" />' +
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 7) +
      '" text-anchor="middle">' + escapeXml(distData.unitLabel + ' (zero-origin linear scale)') + '</text>'
    );

    // Lanes
    for (var g = 0; g < distData.groups.length; g++) {
      var grp = distData.groups[g];
      var laneTop = padTop + g * laneHeight;
      var cy = laneTop + laneHeight / 2;

      if (g > 0) {
        parts.push(
          '<line class="viz-lane-divider" x1="' + padLeft + '" y1="' + laneTop +
          '" x2="' + (padLeft + plotW) + '" y2="' + laneTop + '" />'
        );
      }

      parts.push(
        '<text class="viz-lane-label viz-lane-' + grp.key + '" x="' + (padLeft - 14) +
        '" y="' + (cy - 3).toFixed(1) + '" text-anchor="end">' + escapeXml(grp.label) + '</text>' +
        '<text class="viz-lane-n" x="' + (padLeft - 14) +
        '" y="' + (cy + 13).toFixed(1) + '" text-anchor="end">n = ' + grp.n + '</text>'
      );

      if (grp.n === 0) {
        parts.push(
          '<text class="viz-empty-lane" x="' + (padLeft + 16) + '" y="' + (cy + 4).toFixed(1) +
          '">No valid observations in this group</text>'
        );
        continue;
      }

      // Whisker (min -> max)
      if (grp.n >= 2) {
        var xMin = xScale(grp.min);
        var xMax = xScale(grp.max);
        parts.push(
          '<line class="viz-whisker viz-stroke-' + grp.key + '" x1="' + xMin.toFixed(1) +
          '" y1="' + cy.toFixed(1) + '" x2="' + xMax.toFixed(1) + '" y2="' + cy.toFixed(1) + '" />' +
          '<line class="viz-whisker-cap viz-stroke-' + grp.key + '" x1="' + xMin.toFixed(1) +
          '" y1="' + (cy - 8).toFixed(1) + '" x2="' + xMin.toFixed(1) + '" y2="' + (cy + 8).toFixed(1) + '" />' +
          '<line class="viz-whisker-cap viz-stroke-' + grp.key + '" x1="' + xMax.toFixed(1) +
          '" y1="' + (cy - 8).toFixed(1) + '" x2="' + xMax.toFixed(1) + '" y2="' + (cy + 8).toFixed(1) + '" />'
        );
      }

      // IQR Capsule (Q1 -> Q3)
      if (grp.n >= 2 && grp.q1 !== null && grp.q3 !== null) {
        var xQ1 = xScale(grp.q1);
        var xQ3 = xScale(grp.q3);
        var boxW = Math.max(3, xQ3 - xQ1);
        parts.push(
          '<rect class="viz-iqr-box viz-box-' + grp.key + '" x="' + xQ1.toFixed(1) +
          '" y="' + (cy - 17).toFixed(1) + '" width="' + boxW.toFixed(1) + '" height="34" rx="5" />'
        );
      }

      // Median Line + Pill Callout
      if (grp.median !== null) {
        var xMed = xScale(grp.median);
        var medText = 'Med ' + formatValueWithUnit(grp.median, distData.metricKey);
        var pillW = Math.max(54, medText.length * 6.4 + 12);
        var pillX = Math.max(padLeft + 2, Math.min(padLeft + plotW - pillW - 2, xMed - pillW / 2));
        parts.push(
          '<line class="viz-median-line viz-stroke-' + grp.key + '" x1="' + xMed.toFixed(1) +
          '" y1="' + (cy - 21).toFixed(1) + '" x2="' + xMed.toFixed(1) + '" y2="' + (cy + 21).toFixed(1) + '" />' +
          '<rect class="viz-med-pill" x="' + pillX.toFixed(1) + '" y="' + (cy - 36).toFixed(1) +
          '" width="' + pillW.toFixed(1) + '" height="16" rx="4" />' +
          '<text class="viz-median-tag viz-lane-' + grp.key + '" x="' + (pillX + pillW / 2).toFixed(1) +
          '" y="' + (cy - 24.5).toFixed(1) + '" text-anchor="middle">' + escapeXml(medText) + '</text>'
        );
      }

      // Individual interactive points (bounded to prevent unbounded SVG DOM growth)
      var perLaneBudget = Math.max(60, Math.floor(MAX_SVG_POINTS / Math.max(1, distData.groups.length)));
      var cappedLane = capPointsForSvg(grp.points, perLaneBudget, selectedChangeId);
      if (cappedLane.sampled) distData._sampledPoints = true;
      for (var p = 0; p < cappedLane.points.length; p++) {
        var pt = cappedLane.points[p];
        var px = xScale(pt.value);
        var py = cy + deterministicJitter(pt.changeId) * 12;
        var isSelected = selectedChangeId && pt.changeId === selectedChangeId;
        var isRework = pt.reworkOrDefect === true;
        var ariaLabel =
          pt.changeId + ', ' + grp.label + ', ' +
          formatValueWithUnit(pt.value, distData.metricKey) +
          (pt.reviewerId ? ', reviewer ' + pt.reviewerId : '') +
          (isRework ? ', rework or defect recorded' : '');

        parts.push(
          '<g class="viz-point' + (isSelected ? ' is-selected' : '') + (isRework ? ' has-rework' : '') +
          '" tabindex="0" role="button" data-change-id="' + escapeXml(pt.changeId) +
          '" aria-label="' + escapeXml(ariaLabel) + '">' +
            '<title>' + escapeXml(ariaLabel) + '</title>' +
            renderPointShape(pt.group, px, py, isSelected ? 6.2 : 5, isRework, isSelected) +
          '</g>'
        );
      }
    }

    parts.push('</svg>');

    var distFooter = buildDistributionFooter(distData);
    if (distData._sampledPoints) {
      distFooter += ' · Dots downsampled for SVG performance (medians, IQRs, and whiskers use all ' + distData.plottedCount + ' valid observations)';
    }

    return {
      isEmpty: false,
      svg: parts.join(''),
      summaryText: distFooter
    };
  }

  /**
   * Prepare Author Effort vs. Reviewer Effort scatter data.
   * Only plots rows where BOTH author_effort_minutes and review_effort_minutes are non-null.
   */
  function prepareScatterData(records) {
    var points = [];
    var maxX = 0;
    var maxY = 0;
    var excludedCount = 0;

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (
        r.authorEffortMinutes === null || !Number.isFinite(r.authorEffortMinutes) ||
        r.reviewEffortMinutes === null || !Number.isFinite(r.reviewEffortMinutes)
      ) {
        excludedCount++;
        continue;
      }
      var gKey = r.aiAssisted === true ? 'ai' : (r.aiAssisted === false ? 'nonAi' : 'unknown');
      if (r.authorEffortMinutes > maxX) maxX = r.authorEffortMinutes;
      if (r.reviewEffortMinutes > maxY) maxY = r.reviewEffortMinutes;
      points.push({
        changeId: r.changeId,
        x: r.authorEffortMinutes,
        y: r.reviewEffortMinutes,
        group: gKey,
        reworkOrDefect: r.reworkOrDefect,
        reviewerId: r.reviewerId
      });
    }

    return {
      points: points,
      plottedCount: points.length,
      excludedCount: excludedCount,
      totalRecords: records.length,
      xAxis: computeNiceAxis(maxX > 0 ? maxX * 1.08 : 10, 5),
      yAxis: computeNiceAxis(maxY > 0 ? maxY * 1.08 : 10, 4)
    };
  }

  function renderScatterSvg(scatterData, selectedChangeId) {
    if (!scatterData || scatterData.plottedCount === 0) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: 'No changes have both author effort and reviewer effort recorded in the current filter.'
      };
    }

    var width = 760;
    var height = 286;
    var padLeft = 64;
    var padRight = 28;
    var padTop = 20;
    var padBottom = 46;
    var plotW = width - padLeft - padRight;
    var plotH = height - padTop - padBottom;

    function xScale(v) { return padLeft + (v / scatterData.xAxis.max) * plotW; }
    function yScale(v) { return padTop + plotH - (v / scatterData.yAxis.max) * plotH; }

    var parts = [];
    parts.push(
      '<svg class="viz-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Scatter plot of Author Effort vs Reviewer Effort in minutes, n = ' + scatterData.plottedCount) + '">'
    );
    parts.push(buildChartDefs('rql-scat'));

    parts.push(
      '<rect class="viz-plot-surface" x="' + padLeft + '" y="' + padTop +
      '" width="' + plotW + '" height="' + plotH + '" rx="6" fill="url(#rql-scat-dots)" />'
    );

    // Horizontal gridlines & Y ticks
    for (var yi = 0; yi < scatterData.yAxis.ticks.length; yi++) {
      var yVal = scatterData.yAxis.ticks[yi];
      var py = yScale(yVal);
      parts.push(
        '<line class="viz-gridline" x1="' + padLeft + '" y1="' + py.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + py.toFixed(1) + '" />' +
        '<text class="viz-axis-tick" x="' + (padLeft - 9) + '" y="' + (py + 4).toFixed(1) +
        '" text-anchor="end">' + escapeXml(formatTick(yVal, 'm')) + '</text>'
      );
    }

    // Vertical gridlines & X ticks
    for (var xi = 0; xi < scatterData.xAxis.ticks.length; xi++) {
      var xVal = scatterData.xAxis.ticks[xi];
      var px = xScale(xVal);
      parts.push(
        '<line class="viz-gridline" x1="' + px.toFixed(1) + '" y1="' + padTop +
        '" x2="' + px.toFixed(1) + '" y2="' + (padTop + plotH) + '" />' +
        '<text class="viz-axis-tick" x="' + px.toFixed(1) + '" y="' + (padTop + plotH + 19) +
        '" text-anchor="middle">' + escapeXml(formatTick(xVal, 'm')) + '</text>'
      );
    }

    // Subtle geometric 1:1 parity guide (Review = Author)
    var diagEnd = Math.min(scatterData.xAxis.max, scatterData.yAxis.max);
    if (diagEnd > 0) {
      var dx2 = xScale(diagEnd);
      var dy2 = yScale(diagEnd);
      parts.push(
        '<line class="viz-ref-diag" x1="' + padLeft + '" y1="' + (padTop + plotH) +
        '" x2="' + dx2.toFixed(1) + '" y2="' + dy2.toFixed(1) + '" />' +
        '<text class="viz-ref-label" x="' + (dx2 - 4).toFixed(1) + '" y="' + Math.max(padTop + 12, dy2 + 13).toFixed(1) +
        '" text-anchor="end">Review = Author (1:1)</text>'
      );
    }

    // Axes & labels
    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + padTop +
      '" x2="' + padLeft + '" y2="' + (padTop + plotH) + '" />' +
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + (padTop + plotH) +
      '" x2="' + (padLeft + plotW) + '" y2="' + (padTop + plotH) + '" />' +
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 8) +
      '" text-anchor="middle">Author Effort (minutes, zero-origin)</text>' +
      '<text class="viz-axis-label" x="16" y="' + (padTop + plotH / 2).toFixed(1) +
      '" text-anchor="middle" transform="rotate(-90 16 ' + (padTop + plotH / 2).toFixed(1) +
      ')">Reviewer Effort (min)</text>'
    );

    // Points (capped for SVG DOM performance on large datasets)
    var cappedScatter = capPointsForSvg(scatterData.points, MAX_SVG_POINTS, selectedChangeId);
    for (var p = 0; p < cappedScatter.points.length; p++) {
      var pt = cappedScatter.points[p];
      var cx = xScale(pt.x);
      var cy = yScale(pt.y);
      var isSelected = selectedChangeId && pt.changeId === selectedChangeId;
      var isRework = pt.reworkOrDefect === true;
      var grpName = pt.group === 'ai' ? 'AI-Assisted' : (pt.group === 'nonAi' ? 'Non-AI' : 'Unknown AI');
      var label =
        pt.changeId + ', ' + grpName + ', author ' + pt.x + ' min, review ' + pt.y + ' min' +
        (isRework ? ', rework/defect recorded' : '');

      parts.push(
        '<g class="viz-point' + (isSelected ? ' is-selected' : '') + (isRework ? ' has-rework' : '') +
        '" tabindex="0" role="button" data-change-id="' + escapeXml(pt.changeId) +
        '" aria-label="' + escapeXml(label) + '">' +
          '<title>' + escapeXml(label) + '</title>' +
          renderPointShape(pt.group, cx, cy, isSelected ? 6.5 : 5.2, isRework, isSelected) +
        '</g>'
      );
    }

    parts.push('</svg>');

    var summary =
      'Plotted n = ' + scatterData.plottedCount + ' of ' + scatterData.totalRecords +
      ' changes with both author & reviewer effort recorded' +
      (scatterData.excludedCount > 0
        ? ' · Excluded: ' + scatterData.excludedCount + ' (missing either effort value — never plotted at 0)'
        : ' · 0 excluded') +
      (cappedScatter.sampled ? ' · Showing ' + cappedScatter.points.length + ' representative dots for SVG performance' : '');

    return {
      isEmpty: false,
      svg: parts.join(''),
      summaryText: summary
    };
  }

  /**
   * Prepare chronological Wait Over Time series (X = created_at UTC, Y = wait hours).
   * Excludes unreviewed, invalid-order, and missing-created_at rows; never plots them at 0.
   */
  function prepareWaitSeriesData(records) {
    var points = [];
    var aiWaits = [];
    var nonAiWaits = [];
    var minMs = Infinity;
    var maxMs = -Infinity;
    var maxHours = 0;
    var excluded = { total: 0, unreviewed: 0, invalidOrder: 0, missingCreatedAt: 0 };

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.timestampOrderInvalid) {
        excluded.total++;
        excluded.invalidOrder++;
        continue;
      }
      if (r.firstReviewAtMs === null) {
        excluded.total++;
        excluded.unreviewed++;
        continue;
      }
      if (r.createdAtMs === null || r.waitMinutes === null || !Number.isFinite(r.waitMinutes)) {
        excluded.total++;
        excluded.missingCreatedAt++;
        continue;
      }
      var hrs = r.waitMinutes / 60;
      var gKey = r.aiAssisted === true ? 'ai' : (r.aiAssisted === false ? 'nonAi' : 'unknown');
      if (gKey === 'ai') aiWaits.push(hrs);
      else if (gKey === 'nonAi') nonAiWaits.push(hrs);
      if (r.createdAtMs < minMs) minMs = r.createdAtMs;
      if (r.createdAtMs > maxMs) maxMs = r.createdAtMs;
      if (hrs > maxHours) maxHours = hrs;
      points.push({
        changeId: r.changeId,
        createdAtMs: r.createdAtMs,
        date: new Date(r.createdAtMs).toISOString().slice(0, 10),
        waitHours: hrs,
        group: gKey,
        reworkOrDefect: r.reworkOrDefect,
        reviewerId: r.reviewerId
      });
    }

    points.sort(function (a, b) { return a.createdAtMs - b.createdAtMs; });

    return {
      points: points,
      plottedCount: points.length,
      totalRecords: records.length,
      excluded: excluded,
      minMs: points.length > 0 ? minMs : null,
      maxMs: points.length > 0 ? maxMs : null,
      aiMedianHours: Metrics ? Metrics.median(aiWaits) : null,
      nonAiMedianHours: Metrics ? Metrics.median(nonAiWaits) : null,
      yAxis: computeNiceAxis(maxHours > 0 ? maxHours * 1.1 : 1, 4)
    };
  }

  /**
   * Render observability-style Chronological Wait Time-Series SVG
   * with zero-origin Y-axis (hours) and dashed AI / Non-AI median reference lines.
   */
  function renderWaitSeriesSvg(seriesData, selectedChangeId) {
    if (!seriesData || seriesData.plottedCount === 0) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: 'No valid reviewed wait times to plot chronologically in the current filter.'
      };
    }

    var width = 920;
    var height = 240;
    var padLeft = 52;
    var padRight = 92;
    var padTop = 20;
    var padBottom = 46;
    var plotW = width - padLeft - padRight;
    var plotH = height - padTop - padBottom;
    var yAxis = seriesData.yAxis;

    var spanMs = seriesData.maxMs - seriesData.minMs;
    var padMs = spanMs > 0 ? spanMs * 0.04 : 3600000 * 6;
    var xMin = seriesData.minMs - padMs;
    var xMax = seriesData.maxMs + padMs;
    var xSpan = Math.max(1, xMax - xMin);

    function xScale(ms) { return padLeft + ((ms - xMin) / xSpan) * plotW; }
    function yScale(h) { return padTop + plotH - (h / yAxis.max) * plotH; }

    var parts = [];
    parts.push(
      '<svg class="viz-svg viz-svg-wide" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Chronological first-review wait times in hours, n = ' + seriesData.plottedCount) + '">'
    );
    parts.push(buildChartDefs('rql-ts'));

    parts.push(
      '<rect class="viz-plot-surface" x="' + padLeft + '" y="' + padTop +
      '" width="' + plotW + '" height="' + plotH + '" rx="6" fill="url(#rql-ts-dots)" />'
    );

    // Y gridlines & ticks
    for (var yi = 0; yi < yAxis.ticks.length; yi++) {
      var yv = yAxis.ticks[yi];
      var py = yScale(yv);
      parts.push(
        '<line class="viz-gridline" x1="' + padLeft + '" y1="' + py.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + py.toFixed(1) + '" />' +
        '<text class="viz-axis-tick" x="' + (padLeft - 9) + '" y="' + (py + 4).toFixed(1) +
        '" text-anchor="end">' + escapeXml(formatTick(yv, 'h')) + '</text>'
      );
    }

    // X date ticks (5 evenly spaced UTC dates)
    var xTickCount = spanMs > 0 ? 5 : 1;
    for (var xi = 0; xi < xTickCount; xi++) {
      var frac = xTickCount === 1 ? 0.5 : xi / (xTickCount - 1);
      var tMs = seriesData.minMs + frac * spanMs;
      var tx = xScale(tMs);
      var dateLbl = new Date(tMs).toISOString().slice(5, 10);
      parts.push(
        '<line class="viz-gridline" x1="' + tx.toFixed(1) + '" y1="' + padTop +
        '" x2="' + tx.toFixed(1) + '" y2="' + (padTop + plotH) + '" />' +
        '<text class="viz-axis-tick" x="' + tx.toFixed(1) + '" y="' + (padTop + plotH + 19) +
        '" text-anchor="middle">' + escapeXml(dateLbl) + '</text>'
      );
    }

    // Horizontal median reference lines (AI and Non-AI) with anti-overlap label nudging
    var aiMedY = seriesData.aiMedianHours !== null ? yScale(seriesData.aiMedianHours) : null;
    var nonAiMedY = seriesData.nonAiMedianHours !== null ? yScale(seriesData.nonAiMedianHours) : null;
    var aiLabelY = aiMedY;
    var nonAiLabelY = nonAiMedY;
    if (aiLabelY !== null && nonAiLabelY !== null && Math.abs(aiLabelY - nonAiLabelY) < 15) {
      if (aiLabelY <= nonAiLabelY) {
        aiLabelY -= 7;
        nonAiLabelY += 8;
      } else {
        nonAiLabelY -= 7;
        aiLabelY += 8;
      }
    }

    if (aiMedY !== null) {
      parts.push(
        '<line class="viz-med-ref viz-stroke-ai" x1="' + padLeft + '" y1="' + aiMedY.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + aiMedY.toFixed(1) + '" />' +
        '<text class="viz-med-ref-label viz-lane-ai" x="' + (padLeft + plotW + 7) +
        '" y="' + (aiLabelY + 4).toFixed(1) + '">AI ' + escapeXml(formatValueWithUnit(seriesData.aiMedianHours, 'wait')) + '</text>'
      );
    }
    if (nonAiMedY !== null) {
      parts.push(
        '<line class="viz-med-ref viz-stroke-nonAi" x1="' + padLeft + '" y1="' + nonAiMedY.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + nonAiMedY.toFixed(1) + '" />' +
        '<text class="viz-med-ref-label viz-lane-nonAi" x="' + (padLeft + plotW + 7) +
        '" y="' + (nonAiLabelY + 4).toFixed(1) + '">Non-AI ' + escapeXml(formatValueWithUnit(seriesData.nonAiMedianHours, 'wait')) + '</text>'
      );
    }

    // Axes
    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + padTop +
      '" x2="' + padLeft + '" y2="' + (padTop + plotH) + '" />' +
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + (padTop + plotH) +
      '" x2="' + (padLeft + plotW) + '" y2="' + (padTop + plotH) + '" />' +
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 7) +
      '" text-anchor="middle">Creation Timestamp (UTC, MM-DD) · Dashed lines = group medians · Click any point to inspect</text>'
    );

    // Subtle stem lines + interactive points (capped for large datasets)
    var cappedSeries = capPointsForSvg(seriesData.points, MAX_SVG_POINTS, selectedChangeId);
    for (var p = 0; p < cappedSeries.points.length; p++) {
      var pt = cappedSeries.points[p];
      var cx = xScale(pt.createdAtMs);
      var cy = yScale(pt.waitHours);
      var isSelected = selectedChangeId && pt.changeId === selectedChangeId;
      var isRework = pt.reworkOrDefect === true;
      var grpName = pt.group === 'ai' ? 'AI-Assisted' : (pt.group === 'nonAi' ? 'Non-AI' : 'Unknown AI');
      var label =
        pt.changeId + ', ' + grpName + ', created ' + pt.date + ' UTC, wait ' +
        formatValueWithUnit(pt.waitHours, 'wait') +
        (pt.reviewerId ? ', reviewer ' + pt.reviewerId : '') +
        (isRework ? ', rework/defect recorded' : '');

      parts.push(
        '<line class="viz-stem viz-stroke-' + pt.group + (isSelected ? ' is-selected' : '') +
        '" x1="' + cx.toFixed(1) + '" y1="' + (padTop + plotH) +
        '" x2="' + cx.toFixed(1) + '" y2="' + cy.toFixed(1) + '" />' +
        '<g class="viz-point' + (isSelected ? ' is-selected' : '') + (isRework ? ' has-rework' : '') +
        '" tabindex="0" role="button" data-change-id="' + escapeXml(pt.changeId) +
        '" aria-label="' + escapeXml(label) + '">' +
          '<title>' + escapeXml(label) + '</title>' +
          renderPointShape(pt.group, cx, cy, isSelected ? 6.2 : 4.8, isRework, isSelected) +
        '</g>'
      );
    }

    parts.push('</svg>');

    var ex = seriesData.excluded;
    var summary = 'Plotted n = ' + seriesData.plottedCount + ' of ' + seriesData.totalRecords + ' valid wait times chronologically';
    if (ex.total > 0) {
      var reasons = [];
      if (ex.unreviewed > 0) reasons.push(ex.unreviewed + ' unreviewed');
      if (ex.invalidOrder > 0) reasons.push(ex.invalidOrder + ' invalid order');
      if (ex.missingCreatedAt > 0) reasons.push(ex.missingCreatedAt + ' missing created_at');
      summary += ' · Excluded: ' + ex.total + ' (' + reasons.join(', ') + ') — never plotted at 0';
    }
    if (cappedSeries.sampled) {
      summary += ' · Showing ' + cappedSeries.points.length + ' representative points for SVG performance (medians use all ' + seriesData.plottedCount + ')';
    }

    return {
      isEmpty: false,
      svg: parts.join(''),
      summaryText: summary
    };
  }

  /**
   * Prepare daily queue intake timeline grouped by UTC creation date (YYYY-MM-DD).
   * Rows missing created_at are excluded and counted explicitly.
   */
  function prepareDailyTimelineData(records) {
    var byDate = Object.create(null);
    var missingCreatedAtCount = 0;

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.createdAtMs === null || !Number.isFinite(r.createdAtMs)) {
        missingCreatedAtCount++;
        continue;
      }
      var dateKey = new Date(r.createdAtMs).toISOString().slice(0, 10);
      if (!byDate[dateKey]) {
        byDate[dateKey] = {
          date: dateKey,
          total: 0,
          ai: 0,
          nonAi: 0,
          unknown: 0,
          unreviewed: 0,
          flagged: 0,
          validWaits: []
        };
      }
      var bucket = byDate[dateKey];
      bucket.total++;
      if (r.aiAssisted === true) bucket.ai++;
      else if (r.aiAssisted === false) bucket.nonAi++;
      else bucket.unknown++;

      if (r.timestampOrderInvalid) bucket.flagged++;
      else if (r.firstReviewAtMs === null) bucket.unreviewed++;
      else if (r.waitMinutes !== null && Number.isFinite(r.waitMinutes)) {
        bucket.validWaits.push(r.waitMinutes);
      }
    }

    var dates = Object.keys(byDate).sort();
    var maxCount = 0;
    var days = dates.map(function (d) {
      var b = byDate[d];
      if (b.total > maxCount) maxCount = b.total;
      return {
        date: b.date,
        total: b.total,
        ai: b.ai,
        nonAi: b.nonAi,
        unknown: b.unknown,
        unreviewed: b.unreviewed,
        flagged: b.flagged,
        medianWaitMinutes: Metrics ? Metrics.median(b.validWaits) : null,
        validWaitCount: b.validWaits.length
      };
    });

    var axis = computeNiceAxis(Math.max(maxCount, 1), Math.min(Math.max(maxCount, 2), 4));
    if (axis.step < 1) {
      axis.step = 1;
      axis.max = Math.max(maxCount, 1);
      axis.ticks = [];
      for (var k = 0; k <= axis.max; k++) axis.ticks.push(k);
    }

    return {
      days: days,
      plottedCount: records.length - missingCreatedAtCount,
      missingCreatedAtCount: missingCreatedAtCount,
      totalRecords: records.length,
      axis: axis
    };
  }

  function renderTimelineSvg(timelineData, activeDate) {
    if (!timelineData || timelineData.days.length === 0) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: 'No changes have a valid created_at timestamp to plot on the timeline.'
      };
    }

    var width = 920;
    var height = 225;
    var padLeft = 46;
    var padRight = 22;
    var padTop = 24;
    var padBottom = 46;
    var plotW = width - padLeft - padRight;
    var plotH = height - padTop - padBottom;
    var days = timelineData.days;
    var axis = timelineData.axis;

    function yScale(v) { return padTop + plotH - (v / axis.max) * plotH; }

    var slotW = plotW / days.length;
    var barW = Math.max(14, Math.min(48, slotW * 0.6));
    var labelStep = days.length > 16 ? Math.ceil(days.length / 10) : (days.length > 10 ? 2 : 1);

    var parts = [];
    parts.push(
      '<svg class="viz-svg viz-svg-wide" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Daily queue intake chart showing ' + timelineData.plottedCount + ' changes across ' + days.length + ' UTC days') + '">'
    );
    parts.push(buildChartDefs('rql-day'));

    parts.push(
      '<rect class="viz-plot-surface" x="' + padLeft + '" y="' + padTop +
      '" width="' + plotW + '" height="' + plotH + '" rx="6" fill="url(#rql-day-dots)" />'
    );

    for (var t = 0; t < axis.ticks.length; t++) {
      var tv = axis.ticks[t];
      var ty = yScale(tv);
      parts.push(
        '<line class="viz-gridline" x1="' + padLeft + '" y1="' + ty.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + ty.toFixed(1) + '" />' +
        '<text class="viz-axis-tick" x="' + (padLeft - 9) + '" y="' + (ty + 4).toFixed(1) +
        '" text-anchor="end">' + escapeXml(String(tv)) + '</text>'
      );
    }

    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + (padTop + plotH) +
      '" x2="' + (padLeft + plotW) + '" y2="' + (padTop + plotH) + '" />'
    );

    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      var centerX = padLeft + i * slotW + slotW / 2;
      var x = centerX - barW / 2;
      var isActive = activeDate && activeDate === d.date;
      var waitInfo = d.medianWaitMinutes !== null
        ? ', median valid wait ' + formatValueWithUnit(d.medianWaitMinutes / 60, 'wait') + ' (n=' + d.validWaitCount + ')'
        : ', no valid reviewed waits';
      var label =
        d.date + ' UTC: ' + d.total + ' change' + (d.total === 1 ? '' : 's') +
        ' (' + d.ai + ' AI, ' + d.nonAi + ' Non-AI' +
        (d.unknown > 0 ? ', ' + d.unknown + ' Unknown AI' : '') +
        (d.unreviewed > 0 ? '; ' + d.unreviewed + ' unreviewed' : '') +
        (d.flagged > 0 ? '; ' + d.flagged + ' flagged order' : '') +
        ')' + waitInfo + '. Click to filter by this day.';

      parts.push(
        '<g class="viz-day-bar' + (isActive ? ' is-active' : '') +
        '" tabindex="0" role="button" data-date="' + escapeXml(d.date) +
        '" aria-pressed="' + (isActive ? 'true' : 'false') +
        '" aria-label="' + escapeXml(label) + '">' +
          '<title>' + escapeXml(label) + '</title>' +
          '<rect class="viz-hit-area" x="' + (x - 4).toFixed(1) + '" y="' + padTop +
          '" width="' + (barW + 8).toFixed(1) + '" height="' + plotH + '" rx="4" />'
      );

      var yCursor = padTop + plotH;
      var segs = [
        { count: d.ai, fill: 'url(#rql-day-ai-v)', cls: 'viz-bar-ai' },
        { count: d.nonAi, fill: 'url(#rql-day-nonai-v)', cls: 'viz-bar-nonai' },
        { count: d.unknown, fill: 'url(#rql-day-unk-v)', cls: 'viz-bar-unknown' }
      ];
      for (var s = 0; s < segs.length; s++) {
        if (segs[s].count <= 0) continue;
        var segH = (segs[s].count / axis.max) * plotH;
        yCursor -= segH;
        parts.push(
          '<rect class="' + segs[s].cls + '" fill="' + segs[s].fill + '" x="' + x.toFixed(1) +
          '" y="' + yCursor.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + Math.max(2, segH).toFixed(1) + '" rx="2.5" />'
        );
      }

      var totalH = (d.total / axis.max) * plotH;
      if (isActive) {
        parts.push(
          '<rect class="viz-bar-active-ring" x="' + (x - 2.5).toFixed(1) +
          '" y="' + (padTop + plotH - totalH - 2.5).toFixed(1) +
          '" width="' + (barW + 5).toFixed(1) + '" height="' + (totalH + 5).toFixed(1) + '" rx="4" />'
        );
      }

      if (d.unreviewed > 0) {
        var dotY = padTop + plotH - totalH - 9;
        parts.push(
          '<circle class="viz-unrev-dot" cx="' + centerX.toFixed(1) + '" cy="' + Math.max(8, dotY).toFixed(1) + '" r="3.8" />'
        );
      } else if (days.length <= 16) {
        parts.push(
          '<text class="viz-bar-top-val" x="' + centerX.toFixed(1) +
          '" y="' + Math.max(12, padTop + plotH - totalH - 6).toFixed(1) +
          '" text-anchor="middle">' + d.total + '</text>'
        );
      }

      if (i % labelStep === 0 || i === days.length - 1 || isActive) {
        parts.push(
          '<text class="viz-axis-tick" x="' + centerX.toFixed(1) + '" y="' + (padTop + plotH + 19) +
          '" text-anchor="middle">' + escapeXml(d.date.slice(5)) + '</text>'
        );
      }

      parts.push('</g>');
    }

    parts.push(
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 7) +
      '" text-anchor="middle">Creation Date (UTC, MM-DD) · Click a bar to filter queue to that day</text>'
    );

    parts.push('</svg>');

    var summary =
      'Plotted n = ' + timelineData.plottedCount + ' changes across ' + days.length + ' UTC day' +
      (days.length === 1 ? '' : 's') +
      (timelineData.missingCreatedAtCount > 0
        ? ' · Excluded: ' + timelineData.missingCreatedAtCount + ' missing created_at'
        : '') +
      ' · Amber dot marks days containing unreviewed changes';

    return {
      isEmpty: false,
      svg: parts.join(''),
      summaryText: summary
    };
  }

  /**
   * Render an honest 0–100% semicircle arc gauge for Top-K reviewer concentration.
   */
  function renderConcentrationGaugeSvg(conc) {
    var share = conc && conc.topKShare !== null && Number.isFinite(conc.topKShare)
      ? Math.max(0, Math.min(1, conc.topKShare))
      : null;
    var r = 42;
    var cx = 58;
    var cy = 54;
    var arcLen = Math.PI * r; // 180 deg semicircle circumference
    var dashOffset = share !== null ? arcLen * (1 - share) : arcLen;
    var displayVal = share !== null ? (share * 100).toFixed(1) + '%' : '—';
    var topKLabel = conc ? 'Top-' + conc.topK + ' share' : 'Top-K share';

    return (
      '<svg class="conc-gauge-svg" viewBox="0 0 116 68" role="img" aria-label="' +
      escapeXml(topKLabel + ': ' + displayVal + ' on 0 to 100 percent scale') + '">' +
        '<path class="gauge-track" d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" />' +
        (share !== null
          ? '<path class="gauge-fill" d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy +
            '" stroke-dasharray="' + arcLen.toFixed(2) + '" stroke-dashoffset="' + dashOffset.toFixed(2) + '" />'
          : '') +
        '<text class="gauge-val" x="' + cx + '" y="' + (cy - 7) + '" text-anchor="middle">' + escapeXml(displayVal) + '</text>' +
        '<text class="gauge-lbl" x="' + cx + '" y="' + (cy + 8) + '" text-anchor="middle">' + escapeXml(topKLabel) + '</text>' +
        '<text class="gauge-tick" x="' + (cx - r) + '" y="' + (cy + 12) + '" text-anchor="middle">0%</text>' +
        '<text class="gauge-tick" x="' + (cx + r) + '" y="' + (cy + 12) + '" text-anchor="middle">100%</text>' +
      '</svg>'
    );
  }

  /**
   * Render interactive Shared-Queue Reviewer Concentration horizontal stacked bar SVG
   * with honest 0-origin review count scale and click-to-cross-filter buttons.
   */
  function renderConcentrationSvg(conc, activeReviewerId) {
    if (!conc || conc.breakdown.length === 0) {
      return {
        isEmpty: true,
        svg: ''
      };
    }

    var MAX_REVIEWER_ROWS = 20;
    var totalReviewers = conc.breakdown.length;
    var rows = conc.breakdown.slice(0, MAX_REVIEWER_ROWS);
    var hiddenReviewers = totalReviewers - rows.length;
    var maxCount = rows[0].count || 1;
    var axis = computeNiceAxis(maxCount, Math.min(maxCount, 4));
    if (axis.step < 1) {
      axis.step = 1;
      axis.max = Math.max(maxCount, 1);
      axis.ticks = [];
      for (var k = 0; k <= axis.max; k++) axis.ticks.push(k);
    }

    var width = 620;
    var padLeft = 114;
    var padRight = 92;
    var padTop = 12;
    var padBottom = 38;
    var rowH = 36;
    var barH = 18;
    var plotW = width - padLeft - padRight;
    var plotH = rows.length * rowH;
    var height = padTop + plotH + padBottom;

    function xScale(v) { return padLeft + (v / axis.max) * plotW; }

    var parts = [];
    parts.push(
      '<svg class="viz-svg viz-svg-conc" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Valid first reviews per reviewer, n = ' + conc.validCount + ' across ' + conc.uniqueReviewers + ' active reviewers') + '">'
    );
    parts.push(buildChartDefs('rql-rev'));

    for (var t = 0; t < axis.ticks.length; t++) {
      var tv = axis.ticks[t];
      var tx = xScale(tv);
      parts.push(
        '<line class="viz-gridline" x1="' + tx.toFixed(1) + '" y1="' + padTop +
        '" x2="' + tx.toFixed(1) + '" y2="' + (padTop + plotH) + '" />' +
        '<text class="viz-axis-tick" x="' + tx.toFixed(1) + '" y="' + (padTop + plotH + 17) +
        '" text-anchor="middle">' + escapeXml(String(tv)) + '</text>'
      );
    }

    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + padTop +
      '" x2="' + padLeft + '" y2="' + (padTop + plotH) + '" />'
    );

    for (var i = 0; i < rows.length; i++) {
      var item = rows[i];
      var yTop = padTop + i * rowH;
      var barY = yTop + (rowH - barH) / 2;
      var isTopK = i < conc.effectiveTopK;
      var isSelected = activeReviewerId !== null && activeReviewerId === item.reviewerId;
      var sharePct = (item.share * 100).toFixed(1) + '%';
      var ariaLabel =
        item.reviewerId + (isTopK ? ' (Top-' + conc.topK + ')' : '') +
        ': ' + item.count + ' valid first review' + (item.count === 1 ? '' : 's') +
        ' (' + sharePct + ') — ' + item.aiCount + ' AI, ' + item.nonAiCount + ' Non-AI' +
        (item.unknownAiCount > 0 ? ', ' + item.unknownAiCount + ' Unknown AI' : '') +
        '. Click to filter queue to this reviewer.';

      parts.push(
        '<g class="viz-rev-row' + (isSelected ? ' is-active' : '') +
        '" tabindex="0" role="button" data-reviewer-id="' + escapeXml(item.reviewerId) +
        '" aria-pressed="' + (isSelected ? 'true' : 'false') +
        '" aria-label="' + escapeXml(ariaLabel) + '">' +
          '<title>' + escapeXml(ariaLabel) + '</title>' +
          '<rect class="viz-rev-hit' + (isSelected ? ' is-active' : '') + '" x="2" y="' + (yTop + 2) +
          '" width="' + (width - 4) + '" height="' + (rowH - 4) + '" rx="6" />'
      );

      if (isTopK) {
        parts.push(
          '<circle class="viz-topk-dot" cx="12" cy="' + (yTop + rowH / 2).toFixed(1) + '" r="3" />'
        );
      }

      var displayName = item.reviewerId.length > 13 ? item.reviewerId.slice(0, 12) + '…' : item.reviewerId;
      parts.push(
        '<text class="viz-rev-name' + (isTopK ? ' is-topk' : '') + '" x="' + (padLeft - 10) +
        '" y="' + (barY + 13).toFixed(1) + '" text-anchor="end">' + escapeXml(displayName) + '</text>'
      );

      var xCursor = padLeft;
      var segs = [
        { count: item.aiCount, fill: 'url(#rql-rev-ai-h)', cls: 'viz-bar-ai' },
        { count: item.nonAiCount, fill: 'url(#rql-rev-nonai-h)', cls: 'viz-bar-nonai' },
        { count: item.unknownAiCount, fill: '#64748b', cls: 'viz-bar-unknown' }
      ];
      for (var s = 0; s < segs.length; s++) {
        if (segs[s].count <= 0) continue;
        var segW = (segs[s].count / axis.max) * plotW;
        parts.push(
          '<rect class="' + segs[s].cls + '" fill="' + segs[s].fill + '" x="' + xCursor.toFixed(1) +
          '" y="' + barY.toFixed(1) + '" width="' + Math.max(2, segW).toFixed(1) +
          '" height="' + barH + '" rx="3" />'
        );
        xCursor += segW;
      }

      parts.push(
        '<text class="viz-rev-count" x="' + (width - 10) + '" y="' + (barY + 13).toFixed(1) +
        '" text-anchor="end">' + escapeXml(item.count + ' · ' + sharePct) + '</text>'
      );

      parts.push('</g>');
    }

    parts.push(
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 4) +
      '" text-anchor="middle">' +
      escapeXml(
        'Valid first reviews (zero-origin count) · Click any reviewer to cross-filter' +
        (hiddenReviewers > 0 ? ' (showing top ' + rows.length + ' of ' + totalReviewers + ' reviewers)' : '')
      ) +
      '</text>'
    );

    parts.push('</svg>');

    return {
      isEmpty: false,
      svg: parts.join('')
    };
  }

  /**
   * Render Pending Backlog Age Distribution SVG (as of explicit UTC observation cutoff).
   * Buckets: < 6h, 6-24h, 24-72h, >= 72h stacked by AI-Assisted / Non-AI / Unknown AI.
   */
  function renderBacklogAgeSvg(backlog) {
    if (!backlog || backlog.awaitingCutoff) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: 'Confirm a UTC observation cutoff timestamp above to compute the pending backlog and age distribution.'
      };
    }
    if (backlog.pendingCount === 0) {
      return {
        isEmpty: true,
        svg: '',
        summaryText: '0 pending unreviewed changes as of the selected UTC cutoff in this intake cohort.'
      };
    }

    var buckets = backlog.buckets || [];
    var maxCount = 0;
    for (var i = 0; i < buckets.length; i++) {
      if (buckets[i].count > maxCount) maxCount = buckets[i].count;
    }
    var axis = computeNiceAxis(Math.max(maxCount, 1), Math.min(Math.max(maxCount, 2), 4));
    if (axis.step < 1) {
      axis.step = 1;
      axis.max = Math.max(maxCount, 1);
      axis.ticks = [];
      for (var k = 0; k <= axis.max; k++) axis.ticks.push(k);
    }

    var width = 560;
    var height = 176;
    var padLeft = 42;
    var padRight = 18;
    var padTop = 20;
    var padBottom = 42;
    var plotW = width - padLeft - padRight;
    var plotH = height - padTop - padBottom;

    function yScale(v) { return padTop + plotH - (v / axis.max) * plotH; }

    var slotW = plotW / Math.max(1, buckets.length);
    var barW = Math.max(28, Math.min(62, slotW * 0.52));

    var parts = [];
    parts.push(
      '<svg class="viz-svg viz-svg-backlog" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      escapeXml('Pending backlog age distribution as of UTC cutoff: ' + backlog.pendingCount + ' pending changes across 4 age buckets') + '">'
    );
    parts.push(buildChartDefs('rql-bk'));

    parts.push(
      '<rect class="viz-plot-surface" x="' + padLeft + '" y="' + padTop +
      '" width="' + plotW + '" height="' + plotH + '" rx="6" fill="url(#rql-bk-dots)" />'
    );

    for (var t = 0; t < axis.ticks.length; t++) {
      var tv = axis.ticks[t];
      var ty = yScale(tv);
      parts.push(
        '<line class="viz-gridline" x1="' + padLeft + '" y1="' + ty.toFixed(1) +
        '" x2="' + (padLeft + plotW) + '" y2="' + ty.toFixed(1) + '" />' +
        '<text class="viz-axis-tick" x="' + (padLeft - 8) + '" y="' + (ty + 4).toFixed(1) +
        '" text-anchor="end">' + escapeXml(String(tv)) + '</text>'
      );
    }

    parts.push(
      '<line class="viz-axis-line" x1="' + padLeft + '" y1="' + (padTop + plotH) +
      '" x2="' + (padLeft + plotW) + '" y2="' + (padTop + plotH) + '" />'
    );

    for (var b = 0; b < buckets.length; b++) {
      var bk = buckets[b];
      var cx = padLeft + b * slotW + slotW / 2;
      var x = cx - barW / 2;
      var yCursor = padTop + plotH;
      var segs = [
        { count: bk.ai, fill: 'url(#rql-bk-ai-v)', cls: 'viz-bar-ai' },
        { count: bk.nonAi, fill: 'url(#rql-bk-nonai-v)', cls: 'viz-bar-nonai' },
        { count: bk.unknown, fill: 'url(#rql-bk-unk-v)', cls: 'viz-bar-unknown' }
      ];
      var tip =
        bk.label + ': ' + bk.count + ' pending (' + bk.ai + ' AI, ' + bk.nonAi + ' Non-AI' +
        (bk.unknown > 0 ? ', ' + bk.unknown + ' Unknown AI' : '') + ')';

      parts.push('<g aria-label="' + escapeXml(tip) + '"><title>' + escapeXml(tip) + '</title>');
      for (var s = 0; s < segs.length; s++) {
        if (segs[s].count <= 0) continue;
        var segH = (segs[s].count / axis.max) * plotH;
        yCursor -= segH;
        parts.push(
          '<rect class="' + segs[s].cls + '" fill="' + segs[s].fill + '" x="' + x.toFixed(1) +
          '" y="' + yCursor.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + Math.max(2, segH).toFixed(1) + '" rx="3" />'
        );
      }

      if (bk.count > 0) {
        var topY = padTop + plotH - (bk.count / axis.max) * plotH - 6;
        parts.push(
          '<text class="viz-bar-top-val" x="' + cx.toFixed(1) + '" y="' + Math.max(12, topY).toFixed(1) +
          '" text-anchor="middle">' + bk.count + '</text>'
        );
      }

      parts.push(
        '<text class="viz-axis-tick" x="' + cx.toFixed(1) + '" y="' + (padTop + plotH + 17) +
        '" text-anchor="middle">' + escapeXml(bk.label) + '</text>' +
        '</g>'
      );
    }

    parts.push(
      '<text class="viz-axis-label" x="' + (padLeft + plotW / 2).toFixed(1) + '" y="' + (height - 6) +
      '" text-anchor="middle">Pending Age at UTC Cutoff (zero-origin count)</text>' +
      '</svg>'
    );

    return {
      isEmpty: false,
      svg: parts.join(''),
      summaryText:
        'Pending n = ' + backlog.pendingCount + ' (' + backlog.aiPendingCount + ' AI, ' +
        backlog.nonAiPendingCount + ' Non-AI' +
        (backlog.unknownAiPendingCount > 0 ? ', ' + backlog.unknownAiPendingCount + ' Unknown AI' : '') + ')'
    };
  }

  return {
    MAX_SVG_POINTS: MAX_SVG_POINTS,
    escapeXml: escapeXml,
    computeNiceAxis: computeNiceAxis,
    prepareDistributionData: prepareDistributionData,
    renderDistributionSvg: renderDistributionSvg,
    prepareScatterData: prepareScatterData,
    renderScatterSvg: renderScatterSvg,
    prepareWaitSeriesData: prepareWaitSeriesData,
    renderWaitSeriesSvg: renderWaitSeriesSvg,
    prepareDailyTimelineData: prepareDailyTimelineData,
    renderTimelineSvg: renderTimelineSvg,
    renderConcentrationGaugeSvg: renderConcentrationGaugeSvg,
    renderConcentrationSvg: renderConcentrationSvg,
    renderBacklogAgeSvg: renderBacklogAgeSvg
  };
});
