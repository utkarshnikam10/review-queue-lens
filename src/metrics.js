/**
 * Review Queue Lens — Exploratory Metrics & Concentration Engine
 *
 * Computes descriptive summaries for AI-assisted vs. non-AI code changes:
 * - Median creation-to-first-review wait (unreviewed & invalid-order rows excluded, never 0)
 * - Median author effort (minutes)
 * - Median reviewer effort (minutes)
 * - Acceptance rate by stated fixed deadline
 * - Rework / defect rate
 * - Reviewer concentration (share of first reviews by busiest reviewers)
 *
 * Every metric reports its valid denominator (validCount) and missingCount.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ReviewQueueLens = root.ReviewQueueLens || {};
    root.ReviewQueueLens.Metrics = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function sortNumericAscending(values) {
    return values.slice().sort(function (a, b) {
      return a - b;
    });
  }

  /**
   * Exact linear-interpolated percentile (Type 7 / standard quartile method)
   * and standard median. Returns null for empty arrays.
   */
  function quantile(sortedValues, p) {
    if (!sortedValues || sortedValues.length === 0) return null;
    if (sortedValues.length === 1) return sortedValues[0];
    var idx = (sortedValues.length - 1) * p;
    var lo = Math.floor(idx);
    var hi = Math.ceil(idx);
    if (lo === hi) return sortedValues[lo];
    return sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * (idx - lo);
  }

  function median(values) {
    if (!values || values.length === 0) return null;
    var sorted = sortNumericAscending(values);
    var mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) {
      return sorted[mid];
    }
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function summarizeNumeric(values, totalRows) {
    var validValues = [];
    for (var i = 0; i < values.length; i++) {
      if (values[i] !== null && values[i] !== undefined && Number.isFinite(values[i])) {
        validValues.push(values[i]);
      }
    }
    var validCount = validValues.length;
    var missingCount = totalRows - validCount;
    if (validCount === 0) {
      return {
        median: null,
        q1: null,
        q3: null,
        min: null,
        max: null,
        validCount: 0,
        missingCount: missingCount
      };
    }
    var sorted = sortNumericAscending(validValues);
    return {
      median: median(sorted),
      q1: quantile(sorted, 0.25),
      q3: quantile(sorted, 0.75),
      min: sorted[0],
      max: sorted[sorted.length - 1],
      validCount: validCount,
      missingCount: missingCount
    };
  }

  function summarizeRate(records, fieldName) {
    var validCount = 0;
    var trueCount = 0;
    for (var i = 0; i < records.length; i++) {
      var val = records[i][fieldName];
      if (val === true || val === false) {
        validCount++;
        if (val === true) trueCount++;
      }
    }
    var missingCount = records.length - validCount;
    return {
      rate: validCount > 0 ? trueCount / validCount : null,
      trueCount: trueCount,
      validCount: validCount,
      missingCount: missingCount
    };
  }

  function summarizeWait(records) {
    var validMinutes = [];
    var unreviewedCount = 0;
    var invalidTimestampOrderCount = 0;
    var missingCreatedAtCount = 0;

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.timestampOrderInvalid) {
        invalidTimestampOrderCount++;
      } else if (r.firstReviewAtMs === null) {
        unreviewedCount++;
      } else if (r.createdAtMs === null) {
        missingCreatedAtCount++;
      } else if (r.waitMinutes !== null && Number.isFinite(r.waitMinutes)) {
        validMinutes.push(r.waitMinutes);
      }
    }

    var stats = summarizeNumeric(validMinutes, records.length);
    return {
      medianMinutes: stats.median,
      q1Minutes: stats.q1,
      q3Minutes: stats.q3,
      minMinutes: stats.min,
      maxMinutes: stats.max,
      validCount: stats.validCount,
      missingCount: stats.missingCount,
      unreviewedCount: unreviewedCount,
      invalidTimestampOrderCount: invalidTimestampOrderCount,
      missingCreatedAtCount: missingCreatedAtCount
    };
  }

  /**
   * Reviewer concentration across valid first reviews.
   * Inclusion rule: a row enters the denominator if and only if:
   *   1. timestampOrderInvalid is false (excludes flagged first_review_at < created_at rows),
   *   2. firstReviewAtMs !== null (excludes unreviewed rows, even with a preassigned reviewer_id), and
   *   3. reviewerId is non-empty (excludes reviewed rows missing a reviewer_id).
   * Uses null-prototype maps so reviewer IDs like "toString" or "__proto__" cannot collide.
   */
  function summarizeReviewerConcentration(records, topK) {
    var k = typeof topK === 'number' && topK >= 1 ? Math.floor(topK) : 2;
    var countsByReviewer = Object.create(null);
    var aiByReviewer = Object.create(null);
    var nonAiByReviewer = Object.create(null);
    var unknownAiByReviewer = Object.create(null);
    var validCount = 0;
    var invalidTimestampOrderCount = 0;
    var unreviewedCount = 0;
    var preassignedUnreviewedCount = 0;
    var reviewedMissingReviewerCount = 0;

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var hasReviewer = r.reviewerId !== null && r.reviewerId !== undefined && r.reviewerId !== '';

      if (r.timestampOrderInvalid) {
        invalidTimestampOrderCount++;
        continue;
      }
      if (r.firstReviewAtMs === null) {
        unreviewedCount++;
        if (hasReviewer) {
          preassignedUnreviewedCount++;
        }
        continue;
      }
      if (!hasReviewer) {
        reviewedMissingReviewerCount++;
        continue;
      }

      validCount++;
      var id = r.reviewerId;
      countsByReviewer[id] = (countsByReviewer[id] || 0) + 1;
      if (r.aiAssisted === true) {
        aiByReviewer[id] = (aiByReviewer[id] || 0) + 1;
      } else if (r.aiAssisted === false) {
        nonAiByReviewer[id] = (nonAiByReviewer[id] || 0) + 1;
      } else {
        unknownAiByReviewer[id] = (unknownAiByReviewer[id] || 0) + 1;
      }
    }

    var missingCount = records.length - validCount;
    var breakdown = Object.keys(countsByReviewer)
      .map(function (id) {
        return {
          reviewerId: id,
          count: countsByReviewer[id],
          share: validCount > 0 ? countsByReviewer[id] / validCount : 0,
          aiCount: aiByReviewer[id] || 0,
          nonAiCount: nonAiByReviewer[id] || 0,
          unknownAiCount: unknownAiByReviewer[id] || 0
        };
      })
      .sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        return a.reviewerId.localeCompare(b.reviewerId);
      });

    var uniqueReviewers = breakdown.length;
    if (validCount === 0 || uniqueReviewers === 0) {
      return {
        topK: k,
        effectiveTopK: 0,
        top1Share: null,
        topKShare: null,
        top20PctShare: null,
        top20PctCount: 0,
        uniqueReviewers: 0,
        validCount: 0,
        missingCount: missingCount,
        invalidTimestampOrderCount: invalidTimestampOrderCount,
        unreviewedCount: unreviewedCount,
        preassignedUnreviewedCount: preassignedUnreviewedCount,
        reviewedMissingReviewerCount: reviewedMissingReviewerCount,
        breakdown: []
      };
    }

    var effectiveTopK = Math.min(k, uniqueReviewers);
    var topKSum = 0;
    for (var j = 0; j < effectiveTopK; j++) {
      topKSum += breakdown[j].count;
    }

    var top20PctCount = Math.max(1, Math.ceil(uniqueReviewers * 0.2));
    var top20Sum = 0;
    for (var m = 0; m < top20PctCount; m++) {
      top20Sum += breakdown[m].count;
    }

    return {
      topK: k,
      effectiveTopK: effectiveTopK,
      top1Share: breakdown[0].count / validCount,
      topKShare: topKSum / validCount,
      top20PctShare: top20Sum / validCount,
      top20PctCount: top20PctCount,
      uniqueReviewers: uniqueReviewers,
      validCount: validCount,
      missingCount: missingCount,
      invalidTimestampOrderCount: invalidTimestampOrderCount,
      unreviewedCount: unreviewedCount,
      preassignedUnreviewedCount: preassignedUnreviewedCount,
      reviewedMissingReviewerCount: reviewedMissingReviewerCount,
      breakdown: breakdown
    };
  }

  function summarizeGroup(records, topK) {
    var authorEfforts = records.map(function (r) {
      return r.authorEffortMinutes;
    });
    var reviewEfforts = records.map(function (r) {
      return r.reviewEffortMinutes;
    });

    return {
      totalRows: records.length,
      wait: summarizeWait(records),
      authorEffort: summarizeNumeric(authorEfforts, records.length),
      reviewEffort: summarizeNumeric(reviewEfforts, records.length),
      acceptance: summarizeRate(records, 'acceptedByDeadline'),
      rework: summarizeRate(records, 'reworkOrDefect'),
      concentration: summarizeReviewerConcentration(records, topK)
    };
  }

  /**
   * Filter records based on UI filter controls.
   */
  function filterRecords(records, filters) {
    var f = filters || {};
    var fromMs = f.createdFrom ? Date.parse(f.createdFrom + 'T00:00:00Z') : null;
    var toMs = f.createdTo ? Date.parse(f.createdTo + 'T23:59:59.999Z') : null;
    var status = f.reviewStatus || 'all'; // 'all' | 'reviewed' | 'unreviewed'
    var reviewerFilter = f.reviewerFilter || null; // { mode: 'all' | 'missing' | 'exact', value?: string }
    var legacyReviewer = f.reviewerId !== undefined ? f.reviewerId : 'all';
    var search = f.search ? String(f.search).trim().toLowerCase() : '';
    var hideFlagged = Boolean(f.hideFlagged);
    var onlyFlagged = Boolean(f.onlyFlagged);

    return records.filter(function (r) {
      if (hideFlagged && r.timestampOrderInvalid) return false;
      if (onlyFlagged && !r.timestampOrderInvalid) return false;

      if (fromMs !== null && Number.isFinite(fromMs)) {
        if (r.createdAtMs === null || r.createdAtMs < fromMs) return false;
      }
      if (toMs !== null && Number.isFinite(toMs)) {
        if (r.createdAtMs === null || r.createdAtMs > toMs) return false;
      }

      if (status === 'reviewed' && r.firstReviewAtMs === null) return false;
      if (status === 'unreviewed' && r.firstReviewAtMs !== null) return false;

      if (reviewerFilter) {
        if (reviewerFilter.mode === 'missing') {
          if (r.reviewerId !== null) return false;
        } else if (reviewerFilter.mode === 'exact') {
          if (r.reviewerId !== reviewerFilter.value) return false;
        }
      } else if (legacyReviewer === '__missing__') {
        if (r.reviewerId !== null) return false;
      } else if (legacyReviewer !== 'all') {
        if (r.reviewerId !== legacyReviewer) return false;
      }

      if (search) {
        var idMatch = r.changeId.toLowerCase().indexOf(search) !== -1;
        var revMatch = r.reviewerId ? r.reviewerId.toLowerCase().indexOf(search) !== -1 : false;
        if (!idMatch && !revMatch) return false;
      }

      return true;
    });
  }

  /**
   * Compute full scorecard summary for a set of records.
   */
  function computeScorecard(records, options) {
    var topK = options && options.topK ? options.topK : 2;
    var aiRecords = [];
    var nonAiRecords = [];
    var unknownAiRecords = [];
    var flaggedRecords = [];

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.aiAssisted === true) {
        aiRecords.push(r);
      } else if (r.aiAssisted === false) {
        nonAiRecords.push(r);
      } else {
        unknownAiRecords.push(r);
      }
      if (r.timestampOrderInvalid) {
        flaggedRecords.push(r);
      }
    }

    return {
      totalRows: records.length,
      counts: {
        ai: aiRecords.length,
        nonAi: nonAiRecords.length,
        unknownAi: unknownAiRecords.length,
        flaggedTimestamps: flaggedRecords.length
      },
      ai: summarizeGroup(aiRecords, topK),
      nonAi: summarizeGroup(nonAiRecords, topK),
      overall: summarizeGroup(records, topK),
      flaggedRecords: flaggedRecords
    };
  }

  return {
    median: median,
    quantile: quantile,
    summarizeWait: summarizeWait,
    summarizeReviewerConcentration: summarizeReviewerConcentration,
    summarizeGroup: summarizeGroup,
    filterRecords: filterRecords,
    computeScorecard: computeScorecard
  };
});
