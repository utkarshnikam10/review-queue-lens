'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Parser = require('../src/parser.js');
const Metrics = require('../src/metrics.js');
const Charts = require('../src/charts.js');
const SampleData = require('../src/sample-data.js');

const HEADER =
  'change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect';

test('Parser: accepts valid CSV with BOM, CRLF, quoted fields, and extra columns', () => {
  const csv =
    '\uFEFF' + HEADER + ',notes\r\n' +
    '"CHG-1",ai,2026-03-01T10:00:00Z,2026-03-01T12:30:00Z,"rev-a",45.5,20,yes,no,"quoted, note"\r\n' +
    'CHG-2,non-ai,2026-03-01T10:00:00+02:00,2026-03-01T10:00:00Z,rev-b,60,30,1,0,ok\r\n';

  const res = Parser.parseReviewQueueCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
  assert.deepEqual(res.extraColumns, ['notes']);
  assert.equal(res.records.length, 2);

  assert.equal(res.records[0].changeId, 'CHG-1');
  assert.equal(res.records[0].aiAssisted, true);
  assert.equal(res.records[0].waitMinutes, 150);
  assert.equal(res.records[0].authorEffortMinutes, 45.5);
  assert.equal(res.records[0].acceptedByDeadline, true);
  assert.equal(res.records[0].reworkOrDefect, false);

  // 10:00+02:00 is 08:00Z -> 10:00Z is 120 minutes wait
  assert.equal(res.records[1].aiAssisted, false);
  assert.equal(res.records[1].waitMinutes, 120);
});

test('Parser: treats unknown tokens as missing (null), never zero or false', () => {
  const csv = [
    HEADER,
    'CHG-1,unknown,2026-03-01T10:00:00Z,,NA,null,-,?,N/A',
    'CHG-2,missing,NA,none,,unknown,0,false,true'
  ].join('\n');

  const res = Parser.parseReviewQueueCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.records.length, 2);

  const r1 = res.records[0];
  assert.equal(r1.aiAssisted, null);
  assert.equal(r1.firstReviewAtMs, null);
  assert.equal(r1.waitMinutes, null);
  assert.equal(r1.reviewerId, null);
  assert.equal(r1.authorEffortMinutes, null);
  assert.equal(r1.reviewEffortMinutes, null);
  assert.equal(r1.acceptedByDeadline, null);
  assert.equal(r1.reworkOrDefect, null);

  // Explicit 0 is preserved as 0 (not confused with missing)
  const r2 = res.records[1];
  assert.equal(r2.createdAtMs, null);
  assert.equal(r2.reviewEffortMinutes, 0);
  assert.equal(r2.acceptedByDeadline, false);
  assert.equal(r2.reworkOrDefect, true);
});

test('Parser: rejects malformed inputs (empty, missing headers, bad quotes, wrong cols, bad types, duplicates)', () => {
  assert.equal(Parser.parseReviewQueueCsv('   \n  ').ok, false);

  const missingCol = Parser.parseReviewQueueCsv('change_id,ai_assisted\nCHG-1,true');
  assert.equal(missingCol.ok, false);
  assert.match(missingCol.errors[0], /Missing required CSV column/);

  const unclosedQuote = Parser.parseReviewQueueCsv(HEADER + '\n"CHG-1,true,2026-03-01T10:00:00Z,,,,,,');
  assert.equal(unclosedQuote.ok, false);
  assert.match(unclosedQuote.errors[0], /unclosed quoted field/i);

  const wrongCols = Parser.parseReviewQueueCsv(HEADER + '\nCHG-1,true,2026-03-01T10:00:00Z');
  assert.equal(wrongCols.ok, false);
  assert.match(wrongCols.errors[0], /expected 9 columns, found 3/);

  const dupIds = Parser.parseReviewQueueCsv([
    HEADER,
    'CHG-1,true,2026-03-01T10:00:00Z,,,,,,',
    'CHG-1,false,2026-03-01T11:00:00Z,,,,,,'
  ].join('\n'));
  assert.equal(dupIds.ok, false);
  assert.match(dupIds.errors[0], /duplicate change_id/);

  const negMinutes = Parser.parseReviewQueueCsv(
    HEADER + '\nCHG-1,true,2026-03-01T10:00:00Z,,rev-1,-5,10,true,false'
  );
  assert.equal(negMinutes.ok, false);
  assert.match(negMinutes.errors[0], /must be >= 0/);

  const badBool = Parser.parseReviewQueueCsv(
    HEADER + '\nCHG-1,maybe,2026-03-01T10:00:00Z,,rev-1,10,10,sometimes,nope'
  );
  assert.equal(badBool.ok, false);
  assert.equal(badBool.errors.length, 3);

  const badCalendarDate = Parser.parseReviewQueueCsv(
    HEADER + '\nCHG-1,true,2026-02-30T10:00:00Z,,,,,,'
  );
  assert.equal(badCalendarDate.ok, false);
  assert.match(badCalendarDate.errors[0], /non-existent calendar date/);
});

test('Parser & Metrics: flags timestamps in wrong order and excludes them from wait median', () => {
  const csv = [
    HEADER,
    'CHG-1,true,2026-03-01T10:00:00Z,2026-03-01T12:00:00Z,rev-1,30,15,true,false', // 120 min
    'CHG-2,true,2026-03-01T10:00:00Z,2026-03-01T08:00:00Z,rev-1,40,20,true,false', // reversed!
    'CHG-3,true,2026-03-01T10:00:00Z,,,50,,false,' // unreviewed!
  ].join('\n');

  const res = Parser.parseReviewQueueCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.warnings[0].code, 'TIMESTAMP_ORDER_INVALID');
  assert.equal(res.warnings[0].changeId, 'CHG-2');

  const badRow = res.records.find((r) => r.changeId === 'CHG-2');
  assert.equal(badRow.timestampOrderInvalid, true);
  assert.equal(badRow.waitMinutes, null);

  const sc = Metrics.computeScorecard(res.records);
  // Only CHG-1 (120 min) is valid; CHG-2 (invalid order) and CHG-3 (unreviewed) are excluded, NEVER 0
  assert.equal(sc.ai.wait.medianMinutes, 120);
  assert.equal(sc.ai.wait.validCount, 1);
  assert.equal(sc.ai.wait.missingCount, 2);
  assert.equal(sc.ai.wait.invalidTimestampOrderCount, 1);
  assert.equal(sc.ai.wait.unreviewedCount, 1);
});

test('Metrics: computes exact medians, rates, denominators, and reviewer concentration', () => {
  const csv = [
    HEADER,
    // AI-assisted (4 rows: 3 reviewed, 1 unreviewed)
    'A1,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-1,40,20,true,false',  // wait 60
    'A2,true,2026-03-01T09:00:00Z,2026-03-01T12:00:00Z,rev-1,60,30,true,true',   // wait 180
    'A3,true,2026-03-01T09:00:00Z,2026-03-01T15:00:00Z,rev-2,80,40,false,NA',    // wait 360
    'A4,true,2026-03-01T09:00:00Z,,,NA,,false,false',                            // unreviewed
    // Non-AI (2 rows: even count for median check)
    'N1,false,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,rev-1,100,10,true,false', // wait 120
    'N2,false,2026-03-01T09:00:00Z,2026-03-01T13:00:00Z,rev-3,140,30,NA,true',    // wait 240
    // Unknown AI label (1 row)
    'U1,unknown,2026-03-01T09:00:00Z,2026-03-01T10:30:00Z,rev-2,50,15,true,false' // wait 90
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });

  assert.equal(sc.counts.ai, 4);
  assert.equal(sc.counts.nonAi, 2);
  assert.equal(sc.counts.unknownAi, 1);

  // AI wait: [60, 180, 360] -> median 180, valid 3, missing 1 (unreviewed)
  assert.equal(sc.ai.wait.medianMinutes, 180);
  assert.equal(sc.ai.wait.validCount, 3);
  assert.equal(sc.ai.wait.missingCount, 1);
  assert.equal(sc.ai.wait.unreviewedCount, 1);

  // Non-AI wait: [120, 240] -> median 180, valid 2, missing 0
  assert.equal(sc.nonAi.wait.medianMinutes, 180);
  assert.equal(sc.nonAi.wait.validCount, 2);
  assert.equal(sc.nonAi.wait.missingCount, 0);

  // Author effort
  assert.equal(sc.ai.authorEffort.median, 60); // [40, 60, 80]
  assert.equal(sc.ai.authorEffort.validCount, 3);
  assert.equal(sc.ai.authorEffort.missingCount, 1);
  assert.equal(sc.nonAi.authorEffort.median, 120); // [100, 140]

  // Acceptance rate
  assert.equal(sc.ai.acceptance.rate, 0.5); // 2/4
  assert.equal(sc.ai.acceptance.validCount, 4);
  assert.equal(sc.nonAi.acceptance.rate, 1.0); // 1/1
  assert.equal(sc.nonAi.acceptance.validCount, 1);
  assert.equal(sc.nonAi.acceptance.missingCount, 1);

  // Rework rate
  assert.equal(sc.ai.rework.trueCount, 1);
  assert.equal(sc.ai.rework.validCount, 3);
  assert.equal(sc.ai.rework.missingCount, 1);
  assert.equal(sc.nonAi.rework.rate, 0.5); // 1/2

  // Overall reviewer concentration:
  // rev-1: 3 (2 AI, 1 Non-AI), rev-2: 2 (1 AI, 1 Unknown), rev-3: 1 (1 Non-AI); missing: 1 (A4)
  const conc = sc.overall.concentration;
  assert.equal(conc.validCount, 6);
  assert.equal(conc.missingCount, 1);
  assert.equal(conc.uniqueReviewers, 3);
  assert.equal(conc.top1Share, 3 / 6);
  assert.equal(conc.topKShare, 5 / 6);
  assert.equal(conc.breakdown[0].reviewerId, 'rev-1');
  assert.equal(conc.breakdown[0].aiCount, 2);
  assert.equal(conc.breakdown[0].nonAiCount, 1);
});

test('Metrics: empty and all-missing datasets return null metrics cleanly (never 0)', () => {
  const scEmpty = Metrics.computeScorecard([]);
  assert.equal(scEmpty.ai.wait.medianMinutes, null);
  assert.equal(scEmpty.ai.acceptance.rate, null);
  assert.equal(scEmpty.overall.concentration.topKShare, null);

  const csvAllUnreviewed = [
    HEADER,
    'U1,true,2026-03-01T09:00:00Z,,,,,,',
    'U2,false,2026-03-01T10:00:00Z,,,,,,'
  ].join('\n');
  const parsed = Parser.parseReviewQueueCsv(csvAllUnreviewed);
  const sc = Metrics.computeScorecard(parsed.records);
  assert.equal(sc.ai.wait.medianMinutes, null);
  assert.equal(sc.ai.wait.validCount, 0);
  assert.equal(sc.ai.wait.unreviewedCount, 1);
  assert.equal(sc.nonAi.wait.medianMinutes, null);
  assert.equal(sc.overall.concentration.validCount, 0);
  assert.equal(sc.overall.concentration.missingCount, 2);
});

test('Metrics: filters by date range, review status, reviewer, search, and flagged rows', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  assert.equal(parsed.ok, true);

  const unreviewed = Metrics.filterRecords(parsed.records, { reviewStatus: 'unreviewed' });
  assert.equal(unreviewed.length, 4);
  assert.ok(unreviewed.every((r) => r.firstReviewAtMs === null));

  const missingReviewer = Metrics.filterRecords(parsed.records, { reviewerId: '__missing__' });
  assert.equal(missingReviewer.length, 4);

  const withoutFlagged = Metrics.filterRecords(parsed.records, { hideFlagged: true });
  assert.equal(withoutFlagged.length, parsed.records.length - 1);
  assert.ok(withoutFlagged.every((r) => !r.timestampOrderInvalid));

  const dateSlice = Metrics.filterRecords(parsed.records, {
    createdFrom: '2026-03-02',
    createdTo: '2026-03-02'
  });
  assert.equal(dateSlice.length, 4);
});

test('Synthetic example CSV file matches embedded SampleData and parses with expected structure', () => {
  const csvPath = path.join(__dirname, '..', 'examples', 'synthetic-review-queue.csv');
  const fileText = fs.readFileSync(csvPath, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(fileText, SampleData.SYNTHETIC_CSV);

  const parsed = Parser.parseReviewQueueCsv(fileText);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.records.length, 36);
  assert.equal(parsed.warnings.length, 1);
  assert.equal(parsed.warnings[0].changeId, 'CHG-1028');

  // Verify synthetic dataset concentration excludes 4 unreviewed + 1 invalid-order (CHG-1028)
  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });
  assert.equal(sc.overall.concentration.validCount, 31);
  assert.equal(sc.overall.concentration.missingCount, 5);
  assert.equal(sc.overall.concentration.unreviewedCount, 4);
  assert.equal(sc.overall.concentration.invalidTimestampOrderCount, 1);
  assert.equal(sc.overall.concentration.reviewedMissingReviewerCount, 0);
});

test('Regression: handles prototype-named CSV headers and reviewer_id values without collision', () => {
  const csv = [
    HEADER + ',__proto__,constructor,toString',
    'CHG-1,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,toString,30,15,true,false,x,y,z',
    'CHG-2,false,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,constructor,40,20,true,false,x,y,z',
    'CHG-3,true,2026-03-01T09:00:00Z,2026-03-01T12:00:00Z,valueOf,50,25,true,false,x,y,z',
    'CHG-4,false,2026-03-01T09:00:00Z,2026-03-01T13:00:00Z,__proto__,60,30,true,false,x,y,z',
    'CHG-5,true,2026-03-01T09:00:00Z,2026-03-01T14:00:00Z,toString,70,35,true,false,x,y,z'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.extraColumns, ['__proto__', 'constructor', 'tostring']);

  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });
  const conc = sc.overall.concentration;
  assert.equal(conc.validCount, 5);
  assert.equal(conc.uniqueReviewers, 4);
  assert.equal(conc.top1Share, 2 / 5);
  assert.equal(conc.topKShare, 3 / 5);
  assert.equal(conc.breakdown[0].reviewerId, 'toString');
  assert.equal(conc.breakdown[0].count, 2);
  assert.equal(conc.breakdown[0].aiCount, 2);
  assert.ok(conc.breakdown.some((b) => b.reviewerId === '__proto__' && b.count === 1));
  assert.ok(conc.breakdown.some((b) => b.reviewerId === 'constructor' && b.count === 1));
  assert.ok(conc.breakdown.some((b) => b.reviewerId === 'valueOf' && b.count === 1));

  // Duplicate __proto__ extra header must be rejected
  const dupProtoHeader = HEADER + ',__proto__,__proto__\nCHG-1,true,2026-03-01T09:00:00Z,,,,,,,a,b';
  const dupRes = Parser.parseReviewQueueCsv(dupProtoHeader);
  assert.equal(dupRes.ok, false);
  assert.match(dupRes.errors[0], /duplicate columns/i);
});

test('Regression: rejects malformed quoted CSV, header-only CSV, empty/duplicate headers, and blank change_id', () => {
  const trailingAfterQuote =
    HEADER + '\n"CHG-1"extra,true,2026-03-01T09:00:00Z,,,,,,';
  const r1 = Parser.parseReviewQueueCsv(trailingAfterQuote);
  assert.equal(r1.ok, false);
  assert.match(r1.errors[0], /unexpected character after closing quote/i);

  const spaceAfterQuote =
    HEADER + '\n"CHG-1" ,true,2026-03-01T09:00:00Z,,,,,,';
  assert.equal(Parser.parseReviewQueueCsv(spaceAfterQuote).ok, false);

  const quoteInUnquoted =
    HEADER + '\nCHG"1,true,2026-03-01T09:00:00Z,,,,,,';
  assert.equal(Parser.parseReviewQueueCsv(quoteInUnquoted).ok, false);

  // Header-only CSV (with and without trailing blank lines)
  const headerOnly = Parser.parseReviewQueueCsv(HEADER + '\n\n   \n');
  assert.equal(headerOnly.ok, false);
  assert.match(headerOnly.errors[0], /no data rows/i);

  // Empty header name
  const emptyHeader = Parser.parseReviewQueueCsv(HEADER + ',\nCHG-1,true,2026-03-01T09:00:00Z,,,,,,,');
  assert.equal(emptyHeader.ok, false);
  assert.match(emptyHeader.errors[0], /empty column name/i);

  // Duplicate standard header
  const dupHeader = Parser.parseReviewQueueCsv(HEADER + ',change_id\nCHG-1,true,2026-03-01T09:00:00Z,,,,,,,CHG-1');
  assert.equal(dupHeader.ok, false);
  assert.match(dupHeader.errors[0], /duplicate columns/i);

  // Blank and missing-token change_id
  const blankId = Parser.parseReviewQueueCsv(HEADER + '\n,true,2026-03-01T09:00:00Z,,,,,,');
  assert.equal(blankId.ok, false);
  assert.match(blankId.errors[0], /change_id is required/i);

  const naId = Parser.parseReviewQueueCsv(HEADER + '\nNA,true,2026-03-01T09:00:00Z,,,,,,');
  assert.equal(naId.ok, false);
  assert.match(naId.errors[0], /change_id is required/i);
});

test('Regression: supports documented AI/boolean aliases and UTC default for timezone-less timestamps', () => {
  const csv = [
    HEADER,
    'C1,y,2026-03-01 09:00,2026-03-01T11:30:00Z,rev-1,10,5,y,n',
    'C2,ai-assisted,2026-03-01T14:30:00+0530,2026-03-01T10:00:00Z,rev-1,20,10,yes,no',
    'C3,ai_assisted,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-1,30,15,1,0',
    'C4,non_ai,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-2,40,20,false,true',
    'C5,no-ai,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-2,50,25,n,y',
    'C6,no_ai,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-2,60,30,0,1',
    'C7,human,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-2,70,35,true,false'
  ].join('\n');

  const res = Parser.parseReviewQueueCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.records[0].aiAssisted, true);
  assert.equal(res.records[0].waitMinutes, 150); // 09:00Z -> 11:30Z
  assert.equal(res.records[0].acceptedByDeadline, true);
  assert.equal(res.records[0].reworkOrDefect, false);

  // 14:30+0530 is 09:00Z -> 10:00Z = 60 min wait
  assert.equal(res.records[1].aiAssisted, true);
  assert.equal(res.records[1].waitMinutes, 60);

  assert.equal(res.records[2].aiAssisted, true);
  assert.equal(res.records[3].aiAssisted, false);
  assert.equal(res.records[4].aiAssisted, false);
  assert.equal(res.records[5].aiAssisted, false);
  assert.equal(res.records[6].aiAssisted, false);
});

test('Regression: reviewer concentration strictly excludes preassigned unreviewed, invalid-order, and missing-reviewer rows', () => {
  const csv = [
    HEADER,
    // Valid first review
    'R1,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-a,30,15,true,false',
    // Valid first review with missing created_at (excluded from wait, included in concentration)
    'R2,true,NA,2026-03-01T11:00:00Z,rev-b,40,20,true,false',
    // Unreviewed WITH preassigned reviewer (excluded from concentration!)
    'R3,true,2026-03-01T09:00:00Z,,rev-a,50,,false,',
    // Unreviewed WITHOUT reviewer (excluded from concentration)
    'R4,true,2026-03-01T09:00:00Z,,,60,,false,',
    // Flagged wrong-order timestamp WITH reviewer (excluded from wait AND concentration!)
    'R5,true,2026-03-01T12:00:00Z,2026-03-01T10:00:00Z,rev-a,70,25,true,false',
    // Reviewed WITHOUT reviewer_id (included in wait, excluded from concentration)
    'R6,true,2026-03-01T09:00:00Z,2026-03-01T10:30:00Z,,80,30,true,false'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.warnings.length, 1);

  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });

  // Wait denominator: R1 (60m) and R6 (90m) -> valid 2, missing 4 (2 unreviewed, 1 invalid order, 1 missing created_at)
  assert.equal(sc.ai.wait.validCount, 2);
  assert.equal(sc.ai.wait.missingCount, 4);
  assert.equal(sc.ai.wait.unreviewedCount, 2);
  assert.equal(sc.ai.wait.invalidTimestampOrderCount, 1);
  assert.equal(sc.ai.wait.missingCreatedAtCount, 1);

  // Concentration denominator: ONLY R1 (rev-a) and R2 (rev-b)
  const conc = sc.ai.concentration;
  assert.equal(conc.validCount, 2);
  assert.equal(conc.missingCount, 4);
  assert.equal(conc.unreviewedCount, 2);
  assert.equal(conc.preassignedUnreviewedCount, 1);
  assert.equal(conc.invalidTimestampOrderCount, 1);
  assert.equal(conc.reviewedMissingReviewerCount, 1);
  assert.equal(conc.uniqueReviewers, 2);
  assert.equal(conc.top1Share, 0.5);
  assert.equal(conc.topKShare, 1.0);
});

test('Metrics: reviewEffort, quartiles/IQR, Top-20% share, Top-K saturation, and within-group vs shared-queue concentration', () => {
  const csv = [
    HEADER,
    // AI: 4 reviewed rows (wait: 60, 120, 240, 360; reviewEffort: 10, 20, 40, 50)
    // AI busiest reviewer is rev-1 (3), rev-2 (1) -> AI top-1 = 3/4, top-3 saturates (effectiveTopK=2, 100%)
    'A1,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-1,20,10,true,false',
    'A2,true,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,rev-1,30,20,true,false',
    'A3,true,2026-03-01T09:00:00Z,2026-03-01T13:00:00Z,rev-1,40,40,true,false',
    'A4,true,2026-03-01T09:00:00Z,2026-03-01T15:00:00Z,rev-2,50,50,true,false',
    // Non-AI: 4 reviewed rows across 4 other reviewers -> Non-AI busiest is different (rev-3..6, 1 each)
    'N1,false,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-3,60,15,true,false',
    'N2,false,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,rev-4,70,25,true,false',
    'N3,false,2026-03-01T09:00:00Z,2026-03-01T12:00:00Z,rev-5,80,NA,true,false',
    'N4,false,2026-03-01T09:00:00Z,2026-03-01T13:00:00Z,rev-6,90,35,true,false'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const sc = Metrics.computeScorecard(parsed.records, { topK: 3 });

  // Review effort median & IQR (Type 7 quartiles on [10, 20, 40, 50]: Q1 = 17.5, Q3 = 42.5)
  assert.equal(sc.ai.reviewEffort.median, 30);
  assert.equal(sc.ai.reviewEffort.q1, 17.5);
  assert.equal(sc.ai.reviewEffort.q3, 42.5);
  assert.equal(sc.ai.reviewEffort.validCount, 4);
  assert.equal(sc.ai.reviewEffort.missingCount, 0);

  // Non-AI reviewEffort: [15, 25, 35], missing 1
  assert.equal(sc.nonAi.reviewEffort.median, 25);
  assert.equal(sc.nonAi.reviewEffort.q1, 20);
  assert.equal(sc.nonAi.reviewEffort.q3, 30);
  assert.equal(sc.nonAi.reviewEffort.validCount, 3);
  assert.equal(sc.nonAi.reviewEffort.missingCount, 1);

  // Wait IQR on [60, 120, 240, 360]: Q1 = 105, Q3 = 270
  assert.equal(sc.ai.wait.medianMinutes, 180);
  assert.equal(sc.ai.wait.q1Minutes, 105);
  assert.equal(sc.ai.wait.q3Minutes, 270);

  // Within-group concentration saturation when uniqueReviewers (2) < topK (3)
  assert.equal(sc.ai.concentration.uniqueReviewers, 2);
  assert.equal(sc.ai.concentration.effectiveTopK, 2);
  assert.equal(sc.ai.concentration.topKShare, 1.0);
  assert.equal(sc.nonAi.concentration.uniqueReviewers, 4);
  assert.equal(sc.nonAi.concentration.effectiveTopK, 3);
  assert.equal(sc.nonAi.concentration.topKShare, 3 / 4);

  // Shared-queue concentration across 6 unique reviewers:
  // counts: rev-1 (3), rev-2..6 (1 each). top20PctCount = ceil(6 * 0.2) = 2 -> (3 + 1) / 8 = 0.5
  assert.equal(sc.overall.concentration.uniqueReviewers, 6);
  assert.equal(sc.overall.concentration.top20PctCount, 2);
  assert.equal(sc.overall.concentration.top20PctShare, 4 / 8);
  assert.equal(sc.overall.concentration.topKShare, 5 / 8);
});

test('Regression: reviewerFilter avoids sentinel collisions ("all", "__missing__") and covers search & reviewed filters', () => {
  const csv = [
    HEADER,
    'CHG-ALPHA,true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,all,30,15,true,false',
    'CHG-BETA,false,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,__missing__,40,20,true,false',
    'CHG-GAMMA,true,2026-03-01T09:00:00Z,,,50,,false,'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const exactAll = Metrics.filterRecords(parsed.records, {
    reviewerFilter: { mode: 'exact', value: 'all' }
  });
  assert.deepEqual(exactAll.map((r) => r.changeId), ['CHG-ALPHA']);

  const exactMissingLiteral = Metrics.filterRecords(parsed.records, {
    reviewerFilter: { mode: 'exact', value: '__missing__' }
  });
  assert.deepEqual(exactMissingLiteral.map((r) => r.changeId), ['CHG-BETA']);

  const modeMissing = Metrics.filterRecords(parsed.records, {
    reviewerFilter: { mode: 'missing' }
  });
  assert.deepEqual(modeMissing.map((r) => r.changeId), ['CHG-GAMMA']);

  const modeAll = Metrics.filterRecords(parsed.records, {
    reviewerFilter: { mode: 'all' }
  });
  assert.equal(modeAll.length, 3);

  // Search by changeId and by reviewerId (case-insensitive)
  const searchById = Metrics.filterRecords(parsed.records, { search: 'beta' });
  assert.deepEqual(searchById.map((r) => r.changeId), ['CHG-BETA']);

  const searchByReviewer = Metrics.filterRecords(parsed.records, { search: 'ALL' });
  assert.deepEqual(searchByReviewer.map((r) => r.changeId), ['CHG-ALPHA']);

  // reviewStatus: 'reviewed'
  const reviewedOnly = Metrics.filterRecords(parsed.records, { reviewStatus: 'reviewed' });
  assert.deepEqual(reviewedOnly.map((r) => r.changeId), ['CHG-ALPHA', 'CHG-BETA']);
});

test('Metrics: onlyFlagged filter isolates invalid timestamp-order rows', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const flagged = Metrics.filterRecords(parsed.records, { onlyFlagged: true });
  assert.deepEqual(flagged.map((r) => r.changeId), ['CHG-1028']);
});

test('Charts: computeNiceAxis always uses honest zero-origin scales covering maxVal', () => {
  const ax1 = Charts.computeNiceAxis(21.4, 5);
  assert.equal(ax1.min, 0);
  assert.ok(ax1.max >= 21.4);
  assert.equal(ax1.ticks[0], 0);
  assert.equal(ax1.ticks[ax1.ticks.length - 1], ax1.max);

  const axZero = Charts.computeNiceAxis(0, 4);
  assert.equal(axZero.min, 0);
  assert.ok(axZero.max > 0);
});

test('Charts: distribution SVG plots valid waits only and excludes unreviewed & wrong-order rows', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const dist = Charts.prepareDistributionData(parsed.records, 'wait');

  assert.equal(dist.plottedCount, 31);
  assert.equal(dist.excluded.total, 5);
  assert.equal(dist.excluded.unreviewed, 4);
  assert.equal(dist.excluded.invalidOrder, 1);
  assert.equal(dist.axis.min, 0);

  const rendered = Charts.renderDistributionSvg(dist, 'CHG-1001');
  assert.equal(rendered.isEmpty, false);
  assert.match(rendered.svg, /data-change-id="CHG-1001"/);
  assert.match(rendered.svg, /is-selected/);
  // Unreviewed CHG-1014 and invalid-order CHG-1028 must NEVER be plotted
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1014"/);
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1028"/);
  assert.doesNotMatch(rendered.svg, /NaN/);

  // All-unreviewed dataset produces clean empty state
  const emptyDist = Charts.prepareDistributionData(
    parsed.records.filter((r) => r.firstReviewAtMs === null),
    'wait'
  );
  assert.equal(emptyDist.plottedCount, 0);
  assert.equal(Charts.renderDistributionSvg(emptyDist, null).isEmpty, true);
});

test('Charts: scatter SVG requires both author & review effort and never plots missing as 0', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const scatter = Charts.prepareScatterData(parsed.records);
  // Synthetic has 36 rows: 4 unreviewed (missing reviewEffort), CHG-1013 (missing reviewEffort), CHG-1018 (missing authorEffort) => 30 valid pairs
  assert.equal(scatter.plottedCount, 30);
  assert.equal(scatter.excludedCount, 6);
  assert.equal(scatter.xAxis.min, 0);
  assert.equal(scatter.yAxis.min, 0);

  const rendered = Charts.renderScatterSvg(scatter, 'CHG-1003');
  assert.equal(rendered.isEmpty, false);
  assert.match(rendered.svg, /data-change-id="CHG-1003"/);
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1013"/);
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1018"/);
  assert.doesNotMatch(rendered.svg, /NaN/);
});

test('Charts: daily timeline groups by UTC date, counts missing created_at, and marks active day', () => {
  const csv = [
    HEADER,
    'D1,true,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,rev-1,30,15,true,false',
    'D2,false,2026-03-01T12:00:00Z,,,40,,false,',
    'D3,true,NA,2026-03-02T10:00:00Z,rev-1,50,20,true,false'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  const tl = Charts.prepareDailyTimelineData(parsed.records);
  assert.equal(tl.plottedCount, 2);
  assert.equal(tl.missingCreatedAtCount, 1);
  assert.equal(tl.days.length, 1);
  assert.equal(tl.days[0].date, '2026-03-01');
  assert.equal(tl.days[0].unreviewed, 1);

  const rendered = Charts.renderTimelineSvg(tl, '2026-03-01');
  assert.equal(rendered.isEmpty, false);
  assert.match(rendered.svg, /data-date="2026-03-01"/);
  assert.match(rendered.svg, /viz-bar-active-ring/);
  assert.match(rendered.svg, /viz-unrev-dot/);
});

test('Charts: SVG rendering strictly escapes special/XSS-like CSV strings and handles prototype keys', () => {
  const csv = [
    HEADER,
    '"<img src=x onerror=alert(1)>",true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,"rev&<""script"">",30,15,true,false',
    'CHG-2,false,2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,__proto__,40,20,true,false'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });
  const concSvg = Charts.renderConcentrationSvg(sc.overall.concentration, '__proto__');
  assert.equal(concSvg.isEmpty, false);
  assert.doesNotMatch(concSvg.svg, /<script|<img/i);
  assert.match(concSvg.svg, /&lt;&quot;script&quot;&gt;/);
  assert.match(concSvg.svg, /data-reviewer-id="__proto__"/);

  const distSvg = Charts.renderDistributionSvg(Charts.prepareDistributionData(parsed.records, 'wait'), null);
  assert.doesNotMatch(distSvg.svg, /<img/i);
  assert.match(distSvg.svg, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('Charts: chronological Wait Over Time series excludes unreviewed/wrong-order rows and plots median lines', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const series = Charts.prepareWaitSeriesData(parsed.records);

  assert.equal(series.plottedCount, 31);
  assert.equal(series.excluded.total, 5);
  assert.equal(series.excluded.unreviewed, 4);
  assert.equal(series.excluded.invalidOrder, 1);
  assert.equal(series.yAxis.min, 0);
  assert.ok(series.aiMedianHours > 0);
  assert.ok(series.nonAiMedianHours > 0);

  const rendered = Charts.renderWaitSeriesSvg(series, 'CHG-1007');
  assert.equal(rendered.isEmpty, false);
  assert.match(rendered.svg, /data-change-id="CHG-1007"/);
  assert.match(rendered.svg, /viz-sel-halo/);
  assert.match(rendered.svg, /viz-med-ref/);
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1014"/);
  assert.doesNotMatch(rendered.svg, /data-change-id="CHG-1028"/);
  assert.doesNotMatch(rendered.svg, /NaN/);

  // Empty wait series handled cleanly
  const emptySeries = Charts.prepareWaitSeriesData([]);
  assert.equal(Charts.renderWaitSeriesSvg(emptySeries, null).isEmpty, true);
});

test('Charts: concentration arc gauge renders honest 0-100% scale and handles null share', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const sc = Metrics.computeScorecard(parsed.records, { topK: 2 });
  const gaugeSvg = Charts.renderConcentrationGaugeSvg(sc.overall.concentration);
  assert.match(gaugeSvg, /0%/);
  assert.match(gaugeSvg, /100%/);
  assert.match(gaugeSvg, /Top-2 share/);
  assert.doesNotMatch(gaugeSvg, /NaN/);

  const emptySc = Metrics.computeScorecard([], { topK: 2 });
  const emptyGauge = Charts.renderConcentrationGaugeSvg(emptySc.overall.concentration);
  assert.match(emptyGauge, /—/);
  assert.doesNotMatch(emptyGauge, /NaN/);
});

test('24h Fixed-Horizon: canonical 3-change example (ages 25h, 25h, 11h -> 1/2 = 50%, not 1/3)', () => {
  // Cutoff: 2026-03-10T12:00:00Z
  // C1: created 25h before cutoff (2026-03-09T11:00:00Z), first reviewed after 25h (2026-03-10T12:00:00Z) -> still waiting at 24h!
  // C2: created 25h before cutoff (2026-03-09T11:00:00Z), first reviewed after 4h (2026-03-09T15:00:00Z) -> reviewed by 24h!
  // C3: created 11h before cutoff (2026-03-10T01:00:00Z), unreviewed -> ineligible (<24h follow-up)!
  const cutoffMs = Date.parse('2026-03-10T12:00:00Z');
  const csv = [
    HEADER,
    'C1,true,2026-03-09T11:00:00Z,2026-03-10T12:00:00Z,rev-1,30,15,true,false',
    'C2,true,2026-03-09T11:00:00Z,2026-03-09T15:00:00Z,rev-1,30,15,true,false',
    'C3,true,2026-03-10T01:00:00Z,,,30,,false,'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const res = Metrics.summarizeStillWaitingAt24h(parsed.records, cutoffMs);
  assert.equal(res.eligibleCount, 2);
  assert.equal(res.waitingCount, 1);
  assert.equal(res.reviewedBy24hCount, 1);
  assert.equal(res.rate, 0.5); // 1/2 = 50%, NOT 1/3
  assert.equal(res.insufficientFollowUpCount, 1);
  assert.equal(res.excludedCount, 1);
});

test('24h Fixed-Horizon: exact 24h boundary counts as reviewed; late, unreviewed, and after-cutoff reviews count as waiting', () => {
  const cutoffMs = Date.parse('2026-03-10T12:00:00Z');
  const csv = [
    HEADER,
    // Exactly 24h (24h 00m 00s) -> reviewed by deadline (NOT waiting)
    'EXACT24,true,2026-03-08T10:00:00Z,2026-03-09T10:00:00Z,rev-1,20,10,true,false',
    // 24h + 1 minute -> strictly after 24h (WAITING)
    'LATE24,true,2026-03-08T10:00:00Z,2026-03-09T10:01:00Z,rev-1,20,10,true,false',
    // Unreviewed and created >= 24h before cutoff -> WAITING
    'UNREV,false,2026-03-08T10:00:00Z,,,20,,false,',
    // Review occurred AFTER cutoff (not yet observed as of cutoff) -> treated as WAITING + flagged
    'POSTREV,false,2026-03-08T10:00:00Z,2026-03-10T14:00:00Z,rev-2,20,10,true,false',
    // Created AFTER cutoff -> excluded
    'FUTURE,true,2026-03-10T15:00:00Z,,,20,,false,',
    // Missing created_at -> excluded
    'NOCREATED,false,NA,2026-03-09T10:00:00Z,rev-1,20,10,true,false',
    // Invalid timestamp order -> excluded
    'BADORDER,true,2026-03-08T12:00:00Z,2026-03-08T10:00:00Z,rev-1,20,10,true,false',
    // Exactly 24h before cutoff (eligible!) and reviewed in 2h -> reviewed by deadline
    'EDGE_ELIG,unknown,2026-03-09T12:00:00Z,2026-03-09T14:00:00Z,rev-1,20,10,true,false'
  ].join('\n');

  const parsed = Parser.parseReviewQueueCsv(csv);
  assert.equal(parsed.ok, true);

  const horizon = Metrics.computeHorizonSummary(parsed.records, cutoffMs);
  const ov = horizon.stillWaiting24h.overall;
  // Eligible: EXACT24 (rev), LATE24 (wait), UNREV (wait), POSTREV (wait + post-cutoff flag), EDGE_ELIG (rev) -> 5 eligible, 3 waiting
  assert.equal(ov.eligibleCount, 5);
  assert.equal(ov.waitingCount, 3);
  assert.equal(ov.reviewedBy24hCount, 2);
  assert.equal(ov.rate, 3 / 5);
  assert.equal(ov.reviewAfterCutoffCount, 1);
  assert.equal(ov.createdAfterCutoffCount, 1);
  assert.equal(ov.missingCreatedAtCount, 1);
  assert.equal(ov.invalidTimestampOrderCount, 1);
  assert.equal(ov.insufficientFollowUpCount, 0);

  // Unknown AI (EDGE_ELIG) is included in Overall (5), excluded from AI (2) and Non-AI (2)
  assert.equal(horizon.stillWaiting24h.ai.eligibleCount, 2);
  assert.equal(horizon.stillWaiting24h.ai.waitingCount, 1);
  assert.equal(horizon.stillWaiting24h.nonAi.eligibleCount, 2);
  assert.equal(horizon.stillWaiting24h.nonAi.waitingCount, 2);
});

test('24h Fixed-Horizon: null cutoff returns awaitingCutoff and zero eligible returns null rate', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const awaiting = Metrics.summarizeStillWaitingAt24h(parsed.records, null);
  assert.equal(awaiting.awaitingCutoff, true);
  assert.equal(awaiting.rate, null);
  assert.equal(awaiting.eligibleCount, 0);

  // Cutoff before all rows -> 0 eligible -> rate is null (no-data state); CHG-1028 is invalid order (1), remaining 35 created after cutoff
  const earlyCutoff = Date.parse('2026-03-01T00:00:00Z');
  const zeroElig = Metrics.summarizeStillWaitingAt24h(parsed.records, earlyCutoff);
  assert.equal(zeroElig.awaitingCutoff, false);
  assert.equal(zeroElig.eligibleCount, 0);
  assert.equal(zeroElig.rate, null);
  assert.equal(zeroElig.invalidTimestampOrderCount, 1);
  assert.equal(zeroElig.createdAfterCutoffCount, 35);
});

test('Pending Backlog: computes open count, age distribution buckets, and excludes missing/invalid/future rows', () => {
  const cutoffMs = Date.parse('2026-03-13T18:00:00Z');
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const backlog = Metrics.summarizePendingBacklog(parsed.records, cutoffMs);

  // Synthetic unreviewed rows:
  // CHG-1014 (AI, 2026-03-05T13:00Z -> 197h >=72h)
  // CHG-1030 (Non-AI, 2026-03-12T08:55Z -> 33.08h, 24-72h)
  // CHG-1035 (AI, 2026-03-13T10:00Z -> 8h, 6-24h)
  // CHG-1036 (Non-AI, 2026-03-13T11:15Z -> 6.75h, 6-24h)
  assert.equal(backlog.awaitingCutoff, false);
  assert.equal(backlog.pendingCount, 4);
  assert.equal(backlog.aiPendingCount, 2);
  assert.equal(backlog.nonAiPendingCount, 2);
  assert.equal(backlog.invalidTimestampOrderCount, 1); // CHG-1028
  assert.equal(backlog.buckets[0].count, 0); // <6h
  assert.equal(backlog.buckets[1].count, 2); // 6-24h
  assert.equal(backlog.buckets[2].count, 1); // 24-72h
  assert.equal(backlog.buckets[3].count, 1); // >=72h
  assert.equal(backlog.items[0].changeId, 'CHG-1014');

  const svgRes = Charts.renderBacklogAgeSvg(backlog);
  assert.equal(svgRes.isEmpty, false);
  assert.match(svgRes.svg, /6–24h/);
  assert.doesNotMatch(svgRes.svg, /NaN/);
});

test('Intake Cohort Filter: preserves unreviewed rows when reviewStatus or reviewerFilter is active', () => {
  const parsed = Parser.parseReviewQueueCsv(SampleData.SYNTHETIC_CSV);
  const cutoffMs = Date.parse(SampleData.SYNTHETIC_METADATA.observationCutoffIso);

  const filters = {
    reviewStatus: 'reviewed',
    reviewerFilter: { mode: 'exact', value: 'rev-alex' },
    createdFrom: '2026-03-02',
    createdTo: '2026-03-06'
  };

  const displayFiltered = Metrics.filterRecords(parsed.records, filters);
  const intakeCohort = Metrics.filterIntakeCohort(parsed.records, filters);

  // Display filter removes unreviewed CHG-1014 and non-rev-alex rows, while intake cohort keeps all changes in 2026-03-02..06
  assert.ok(displayFiltered.every((r) => r.firstReviewAtMs !== null && r.reviewerId === 'rev-alex'));
  assert.ok(intakeCohort.some((r) => r.changeId === 'CHG-1014' && r.firstReviewAtMs === null));

  const horizon = Metrics.computeHorizonSummary(intakeCohort, cutoffMs);
  assert.equal(horizon.stillWaiting24h.overall.waitingCount, 1); // CHG-1014
  assert.equal(horizon.stillWaiting24h.overall.eligibleCount, intakeCohort.length);
});

test('Hardening: parser rejects CSV exceeding MAX_DATA_ROWS and charts bound SVG point count', () => {
  // Build a synthetic oversized CSV exceeding MAX_DATA_ROWS (25,000 + 1 rows)
  const lines = [HEADER];
  for (let i = 1; i <= Parser.MAX_DATA_ROWS + 1; i++) {
    lines.push('R-' + i + ',true,2026-03-01T09:00:00Z,2026-03-01T10:00:00Z,rev-1,10,5,true,false');
  }
  const overRes = Parser.parseReviewQueueCsv(lines.join('\n'));
  assert.equal(overRes.ok, false);
  assert.match(overRes.errors[0], /maximum supported limit/i);

  // Charts cap rendered SVG points on large valid datasets (e.g., 1,200 rows) while preserving exact medians
  const bigLines = [HEADER];
  for (let i = 1; i <= 1200; i++) {
    bigLines.push('B-' + i + ',' + (i % 2 === 0 ? 'true' : 'false') + ',2026-03-01T09:00:00Z,2026-03-01T11:00:00Z,rev-1,30,15,true,false');
  }
  const bigParsed = Parser.parseReviewQueueCsv(bigLines.join('\n'));
  assert.equal(bigParsed.ok, true);
  const distSvg = Charts.renderDistributionSvg(Charts.prepareDistributionData(bigParsed.records, 'wait'), 'B-999');
  const renderedDots = (distSvg.svg.match(/<g class="viz-point/g) || []).length;
  assert.ok(renderedDots <= Charts.MAX_SVG_POINTS + 2);
  assert.match(distSvg.svg, /data-change-id="B-999"/);
  assert.match(distSvg.summaryText, /downsampled/i);
});
