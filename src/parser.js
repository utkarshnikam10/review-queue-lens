/**
 * Review Queue Lens — CSV Parser & Validator
 *
 * Parses local CSV files representing code changes in a review queue.
 * - Treats recognized unknown tokens as null (missing), never zero.
 * - Rejects malformed inputs (missing required headers, wrong column counts,
 *   unclosed quotes, duplicate change_id, invalid numbers/booleans/timestamps).
 * - Flags timestamps in the wrong order (first_review_at < created_at) so they
 *   are surfaced to the user and excluded from wait-time calculations.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ReviewQueueLens = root.ReviewQueueLens || {};
    root.ReviewQueueLens.Parser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB defensible client-side CSV size limit
  var MAX_DATA_ROWS = 25000;            // 25,000 rows keeps synchronous in-memory stats responsive

  var REQUIRED_COLUMNS = [
    'change_id',
    'ai_assisted',
    'created_at',
    'first_review_at',
    'reviewer_id',
    'author_effort_minutes',
    'review_effort_minutes',
    'accepted_by_deadline',
    'rework_or_defect'
  ];

  var MISSING_TOKENS = new Set([
    '',
    'na',
    'n/a',
    'null',
    'none',
    'unknown',
    'unk',
    '?',
    '-',
    'missing'
  ]);

  var AI_TRUE_TOKENS = new Set(['true', 'yes', 'y', '1', 'ai', 'ai-assisted', 'ai_assisted']);
  var AI_FALSE_TOKENS = new Set(['false', 'no', 'n', '0', 'non-ai', 'non_ai', 'no-ai', 'no_ai', 'human']);

  var BOOL_TRUE_TOKENS = new Set(['true', 'yes', 'y', '1']);
  var BOOL_FALSE_TOKENS = new Set(['false', 'no', 'n', '0']);

  function isMissingToken(raw) {
    if (raw === null || raw === undefined) return true;
    return MISSING_TOKENS.has(String(raw).trim().toLowerCase());
  }

  /**
   * RFC 4180 compliant CSV tokenizer.
   * Returns { rows: string[][], rowLineNumbers: number[] } or throws Error on malformed quoting.
   */
  function parseCsvRows(text) {
    if (typeof text !== 'string') {
      throw new Error('CSV input must be a string.');
    }

    // Strip UTF-8 BOM if present
    var input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    if (input.trim().length === 0) {
      throw new Error('CSV file is empty.');
    }

    var rows = [];
    var rowLineNumbers = [];
    var currentRow = [];
    var currentField = '';
    var inQuotes = false;
    var quoteJustClosed = false;
    var fieldStarted = false;
    var lineNumber = 1;
    var rowStartLine = 1;

    for (var i = 0; i < input.length; i++) {
      var ch = input[i];
      var next = input[i + 1];

      if (inQuotes) {
        if (ch === '"') {
          if (next === '"') {
            currentField += '"';
            i++;
          } else {
            inQuotes = false;
            quoteJustClosed = true;
          }
        } else {
          if (ch === '\r' && next === '\n') {
            currentField += '\n';
            i++;
            lineNumber++;
          } else if (ch === '\n' || ch === '\r') {
            currentField += '\n';
            lineNumber++;
          } else {
            currentField += ch;
          }
        }
      } else {
        if (quoteJustClosed) {
          if (ch === ',') {
            currentRow.push(currentField);
            currentField = '';
            fieldStarted = false;
            quoteJustClosed = false;
          } else if (ch === '\r' && next === '\n') {
            currentRow.push(currentField);
            rows.push(currentRow);
            rowLineNumbers.push(rowStartLine);
            currentRow = [];
            currentField = '';
            fieldStarted = false;
            quoteJustClosed = false;
            i++;
            lineNumber++;
            rowStartLine = lineNumber;
          } else if (ch === '\n' || ch === '\r') {
            currentRow.push(currentField);
            rows.push(currentRow);
            rowLineNumbers.push(rowStartLine);
            currentRow = [];
            currentField = '';
            fieldStarted = false;
            quoteJustClosed = false;
            lineNumber++;
            rowStartLine = lineNumber;
          } else {
            throw new Error(
              'Malformed CSV: unexpected character after closing quote at line ' + lineNumber + '.'
            );
          }
        } else if (ch === '"' && !fieldStarted && currentField.length === 0) {
          inQuotes = true;
          fieldStarted = true;
        } else if (ch === '"') {
          throw new Error('Malformed CSV quote at line ' + lineNumber + '.');
        } else if (ch === ',') {
          currentRow.push(currentField);
          currentField = '';
          fieldStarted = false;
        } else if (ch === '\r' && next === '\n') {
          currentRow.push(currentField);
          rows.push(currentRow);
          rowLineNumbers.push(rowStartLine);
          currentRow = [];
          currentField = '';
          fieldStarted = false;
          i++;
          lineNumber++;
          rowStartLine = lineNumber;
        } else if (ch === '\n' || ch === '\r') {
          currentRow.push(currentField);
          rows.push(currentRow);
          rowLineNumbers.push(rowStartLine);
          currentRow = [];
          currentField = '';
          fieldStarted = false;
          lineNumber++;
          rowStartLine = lineNumber;
        } else {
          currentField += ch;
          if (ch !== ' ' && ch !== '\t') {
            fieldStarted = true;
          }
        }
      }
    }

    if (inQuotes) {
      throw new Error('Malformed CSV: unclosed quoted field starting at line ' + rowStartLine + '.');
    }

    // Push final row if non-empty
    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
      rowLineNumbers.push(rowStartLine);
    }

    // Filter out trailing/blank lines (lines with a single empty field)
    var filteredRows = [];
    var filteredLines = [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var isBlank = row.length === 1 && row[0].trim() === '';
      if (!isBlank) {
        filteredRows.push(row);
        filteredLines.push(rowLineNumbers[r]);
      }
    }

    return { rows: filteredRows, rowLineNumbers: filteredLines };
  }

  /**
   * Strictly parse an ISO 8601 timestamp (YYYY-MM-DDTHH:MM[:SS[.sss]][Z|±HH:MM]
   * or YYYY-MM-DD HH:MM[:SS]). Rejects invalid calendar dates like 2026-02-30.
   * Returns epoch milliseconds (number) or null if missing.
   */
  function parseTimestamp(raw, fieldName, lineNumber) {
    if (isMissingToken(raw)) return null;
    var trimmed = String(raw).trim();

    var isoPattern = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?$/i;
    var match = isoPattern.exec(trimmed);
    if (!match) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): invalid timestamp "' + trimmed +
        '". Expected ISO 8601 format (e.g. 2026-03-02T09:15:00Z).'
      );
    }

    var year = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var day = parseInt(match[3], 10);
    var hour = parseInt(match[4], 10);
    var minute = parseInt(match[5], 10);
    var second = match[6] ? parseInt(match[6], 10) : 0;

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): out-of-range date/time "' + trimmed + '".'
      );
    }

    // Verify calendar validity (e.g., catch Feb 30 or Apr 31)
    var checkDate = new Date(Date.UTC(year, month - 1, day));
    if (
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() !== month - 1 ||
      checkDate.getUTCDate() !== day
    ) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): non-existent calendar date "' + trimmed + '".'
      );
    }

    var normalized =
      match[1] + '-' + match[2] + '-' + match[3] + 'T' +
      match[4] + ':' + match[5] + ':' + (match[6] || '00') +
      (match[7] ? '.' + match[7].slice(0, 3) : '') +
      (match[8] ? match[8].toUpperCase() : 'Z');

    // Normalize timezone offsets like +0530 to +05:30 for consistent Date.parse
    if (match[8] && /^[+-]\d{4}$/.test(match[8])) {
      var tz = match[8];
      normalized = normalized.slice(0, -5) + tz.slice(0, 3) + ':' + tz.slice(3);
    }

    var ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): could not parse timestamp "' + trimmed + '".'
      );
    }
    return ms;
  }

  function parseAiLabel(raw, lineNumber) {
    if (isMissingToken(raw)) return null;
    var token = String(raw).trim().toLowerCase();
    if (AI_TRUE_TOKENS.has(token)) return true;
    if (AI_FALSE_TOKENS.has(token)) return false;
    throw new Error(
      'Line ' + lineNumber + ' (ai_assisted): unrecognized value "' + String(raw).trim() +
      '". Use true/false, yes/no, ai/non-ai, 1/0, or leave blank/NA for unknown.'
    );
  }

  function parseBoolean(raw, fieldName, lineNumber) {
    if (isMissingToken(raw)) return null;
    var token = String(raw).trim().toLowerCase();
    if (BOOL_TRUE_TOKENS.has(token)) return true;
    if (BOOL_FALSE_TOKENS.has(token)) return false;
    throw new Error(
      'Line ' + lineNumber + ' (' + fieldName + '): unrecognized boolean "' + String(raw).trim() +
      '". Use true/false, yes/no, 1/0, or leave blank/NA for unknown.'
    );
  }

  function parseNonNegativeMinutes(raw, fieldName, lineNumber) {
    if (isMissingToken(raw)) return null;
    var trimmed = String(raw).trim();
    if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(trimmed)) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): invalid number "' + trimmed +
        '". Expected non-negative minutes or blank/NA.'
      );
    }
    var val = Number(trimmed);
    if (!Number.isFinite(val) || val < 0) {
      throw new Error(
        'Line ' + lineNumber + ' (' + fieldName + '): value must be >= 0 (got ' + trimmed + ').'
      );
    }
    return val;
  }

  function parseOptionalString(raw) {
    if (isMissingToken(raw)) return null;
    return String(raw).trim();
  }

  /**
   * Main entry point: parses CSV text into structured, validated records.
   * Returns {
   *   ok: boolean,
   *   errors: string[],
   *   warnings: Array<{ lineNumber: number, changeId: string, code: string, message: string }>,
   *   records: Array<Object>,
   *   extraColumns: string[]
   * }
   */
  function parseReviewQueueCsv(csvText) {
    var parsed;
    try {
      parsed = parseCsvRows(csvText);
    } catch (err) {
      return {
        ok: false,
        errors: [err.message],
        warnings: [],
        records: [],
        extraColumns: []
      };
    }

    if (parsed.rows.length === 0) {
      return {
        ok: false,
        errors: ['CSV file contains no header row.'],
        warnings: [],
        records: [],
        extraColumns: []
      };
    }

    var rawHeaders = parsed.rows[0].map(function (h) {
      return h.trim().toLowerCase();
    });

    // Check duplicate header names using a null-prototype map to avoid prototype collisions
    var headerIndex = Object.create(null);
    var duplicateHeaders = [];
    for (var h = 0; h < rawHeaders.length; h++) {
      var name = rawHeaders[h];
      if (!name) {
        return {
          ok: false,
          errors: ['Header row contains an empty column name at position ' + (h + 1) + '.'],
          warnings: [],
          records: [],
          extraColumns: []
        };
      }
      if (name in headerIndex) {
        duplicateHeaders.push(name);
      } else {
        headerIndex[name] = h;
      }
    }

    if (duplicateHeaders.length > 0) {
      return {
        ok: false,
        errors: ['Header row contains duplicate columns: ' + duplicateHeaders.join(', ') + '.'],
        warnings: [],
        records: [],
        extraColumns: []
      };
    }

    var missingHeaders = REQUIRED_COLUMNS.filter(function (col) {
      return !(col in headerIndex);
    });

    if (missingHeaders.length > 0) {
      return {
        ok: false,
        errors: [
          'Missing required CSV column(s): ' + missingHeaders.join(', ') +
          '. Required columns: ' + REQUIRED_COLUMNS.join(', ') + '.'
        ],
        warnings: [],
        records: [],
        extraColumns: []
      };
    }

    var extraColumns = rawHeaders.filter(function (col) {
      return REQUIRED_COLUMNS.indexOf(col) === -1;
    });

    if (parsed.rows.length < 2) {
      return {
        ok: false,
        errors: ['CSV file contains a header row but no data rows. Add at least one code change row.'],
        warnings: [],
        records: [],
        extraColumns: extraColumns
      };
    }

    var dataRowCount = parsed.rows.length - 1;
    if (dataRowCount > MAX_DATA_ROWS) {
      return {
        ok: false,
        errors: [
          'CSV exceeds the maximum supported limit of ' + MAX_DATA_ROWS.toLocaleString() +
          ' code change rows (found ' + dataRowCount.toLocaleString() +
          '). Filter to a smaller window (e.g., 2–4 weeks) before uploading.'
        ],
        warnings: [],
        records: [],
        extraColumns: extraColumns
      };
    }

    var expectedColCount = rawHeaders.length;
    var errors = [];
    var warnings = [];
    var records = [];
    var seenIds = new Set();

    for (var i = 1; i < parsed.rows.length; i++) {
      var row = parsed.rows[i];
      var lineNumber = parsed.rowLineNumbers[i];

      if (row.length !== expectedColCount) {
        errors.push(
          'Line ' + lineNumber + ': expected ' + expectedColCount +
          ' columns, found ' + row.length + '.'
        );
        continue;
      }

      var getVal = function (col) {
        return row[headerIndex[col]];
      };

      var changeId = String(getVal('change_id') || '').trim();
      if (!changeId || isMissingToken(changeId)) {
        errors.push('Line ' + lineNumber + ' (change_id): change_id is required and cannot be blank or missing.');
        continue;
      }
      if (seenIds.has(changeId)) {
        errors.push('Line ' + lineNumber + ' (change_id): duplicate change_id "' + changeId + '".');
        continue;
      }
      seenIds.add(changeId);

      var rowErrorsBefore = errors.length;
      var aiAssisted = null;
      var createdAtMs = null;
      var firstReviewAtMs = null;
      var authorEffortMinutes = null;
      var reviewEffortMinutes = null;
      var acceptedByDeadline = null;
      var reworkOrDefect = null;

      try {
        aiAssisted = parseAiLabel(getVal('ai_assisted'), lineNumber);
      } catch (e) {
        errors.push(e.message);
      }

      try {
        createdAtMs = parseTimestamp(getVal('created_at'), 'created_at', lineNumber);
      } catch (e) {
        errors.push(e.message);
      }

      try {
        firstReviewAtMs = parseTimestamp(getVal('first_review_at'), 'first_review_at', lineNumber);
      } catch (e) {
        errors.push(e.message);
      }

      try {
        authorEffortMinutes = parseNonNegativeMinutes(
          getVal('author_effort_minutes'),
          'author_effort_minutes',
          lineNumber
        );
      } catch (e) {
        errors.push(e.message);
      }

      try {
        reviewEffortMinutes = parseNonNegativeMinutes(
          getVal('review_effort_minutes'),
          'review_effort_minutes',
          lineNumber
        );
      } catch (e) {
        errors.push(e.message);
      }

      try {
        acceptedByDeadline = parseBoolean(
          getVal('accepted_by_deadline'),
          'accepted_by_deadline',
          lineNumber
        );
      } catch (e) {
        errors.push(e.message);
      }

      try {
        reworkOrDefect = parseBoolean(
          getVal('rework_or_defect'),
          'rework_or_defect',
          lineNumber
        );
      } catch (e) {
        errors.push(e.message);
      }

      if (errors.length > rowErrorsBefore) {
        continue;
      }

      var reviewerId = parseOptionalString(getVal('reviewer_id'));
      var timestampOrderInvalid = false;
      var waitMinutes = null;

      if (createdAtMs !== null && firstReviewAtMs !== null) {
        if (firstReviewAtMs < createdAtMs) {
          timestampOrderInvalid = true;
          warnings.push({
            lineNumber: lineNumber,
            changeId: changeId,
            code: 'TIMESTAMP_ORDER_INVALID',
            message:
              'Line ' + lineNumber + ' (' + changeId + '): first_review_at (' +
              String(getVal('first_review_at')).trim() + ') is earlier than created_at (' +
              String(getVal('created_at')).trim() + '). Excluded from wait-time calculations.'
          });
        } else {
          waitMinutes = (firstReviewAtMs - createdAtMs) / 60000;
        }
      }

      records.push({
        lineNumber: lineNumber,
        changeId: changeId,
        aiAssisted: aiAssisted,
        createdAtRaw: isMissingToken(getVal('created_at')) ? null : String(getVal('created_at')).trim(),
        createdAtMs: createdAtMs,
        firstReviewAtRaw: isMissingToken(getVal('first_review_at')) ? null : String(getVal('first_review_at')).trim(),
        firstReviewAtMs: firstReviewAtMs,
        reviewerId: reviewerId,
        authorEffortMinutes: authorEffortMinutes,
        reviewEffortMinutes: reviewEffortMinutes,
        acceptedByDeadline: acceptedByDeadline,
        reworkOrDefect: reworkOrDefect,
        timestampOrderInvalid: timestampOrderInvalid,
        waitMinutes: waitMinutes
      });
    }

    if (errors.length > 0) {
      return {
        ok: false,
        errors: errors,
        warnings: warnings,
        records: [],
        extraColumns: extraColumns
      };
    }

    return {
      ok: true,
      errors: [],
      warnings: warnings,
      records: records,
      extraColumns: extraColumns
    };
  }

  return {
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    MAX_DATA_ROWS: MAX_DATA_ROWS,
    REQUIRED_COLUMNS: REQUIRED_COLUMNS,
    MISSING_TOKENS: Array.from(MISSING_TOKENS),
    isMissingToken: isMissingToken,
    parseCsvRows: parseCsvRows,
    parseTimestamp: parseTimestamp,
    parseReviewQueueCsv: parseReviewQueueCsv
  };
});
