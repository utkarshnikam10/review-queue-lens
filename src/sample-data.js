/**
 * Review Queue Lens — Synthetic Example Dataset
 *
 * Clearly synthetic, illustrative data for exploring the scorecard interface.
 * Matches examples/synthetic-review-queue.csv. Not empirical study evidence.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ReviewQueueLens = root.ReviewQueueLens || {};
    root.ReviewQueueLens.SampleData = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SYNTHETIC_METADATA = {
    name: 'Synthetic Example Dataset (illustrative, not empirical)',
    filename: 'synthetic-review-queue.csv',
    deadlineDefinition: 'Accepted within 5 business days of creation (synthetic example)',
    observationCutoffIso: '2026-03-13T18:00:00Z',
    observationCutoffNote: 'Fixed synthetic snapshot cutoff 5 hours after the final observed timestamp (2026-03-13T13:00:00Z)',
    isSynthetic: true
  };

  var SYNTHETIC_CSV = [
    'change_id,ai_assisted,created_at,first_review_at,reviewer_id,author_effort_minutes,review_effort_minutes,accepted_by_deadline,rework_or_defect',
    'CHG-1001,true,2026-03-02T09:10:00Z,2026-03-02T14:40:00Z,rev-alex,65,42,true,false',
    'CHG-1002,false,2026-03-02T09:45:00Z,2026-03-02T13:15:00Z,rev-priya,95,28,true,false',
    'CHG-1003,true,2026-03-02T11:00:00Z,2026-03-02T18:30:00Z,rev-alex,50,55,true,true',
    'CHG-1004,false,2026-03-02T13:20:00Z,2026-03-03T09:20:00Z,rev-sam,110,35,true,false',
    'CHG-1005,true,2026-03-03T08:30:00Z,2026-03-03T15:00:00Z,rev-priya,45,48,true,false',
    'CHG-1006,false,2026-03-03T10:15:00Z,2026-03-03T16:45:00Z,rev-alex,85,30,true,false',
    'CHG-1007,true,2026-03-03T14:00:00Z,2026-03-04T10:30:00Z,rev-jordan,70,60,false,true',
    'CHG-1008,false,2026-03-04T09:00:00Z,2026-03-04T13:30:00Z,rev-priya,120,25,true,false',
    'CHG-1009,true,2026-03-04T10:30:00Z,2026-03-04T19:00:00Z,rev-alex,55,50,true,false',
    'CHG-1010,unknown,2026-03-04T11:45:00Z,2026-03-04T16:15:00Z,rev-mei,80,32,true,false',
    'CHG-1011,false,2026-03-04T14:20:00Z,2026-03-05T10:50:00Z,rev-alex,105,40,true,true',
    'CHG-1012,true,2026-03-05T08:45:00Z,2026-03-05T16:15:00Z,rev-priya,60,52,true,false',
    'CHG-1013,false,2026-03-05T09:30:00Z,2026-03-05T14:00:00Z,rev-sam,90,NA,true,false',
    'CHG-1014,true,2026-03-05T13:00:00Z,,,48,,false,',
    'CHG-1015,false,2026-03-06T08:50:00Z,2026-03-06T15:20:00Z,rev-priya,115,34,true,false',
    'CHG-1016,true,2026-03-06T10:00:00Z,2026-03-06T17:30:00Z,rev-alex,72,58,false,true',
    'CHG-1017,false,2026-03-06T13:45:00Z,2026-03-07T09:15:00Z,rev-jordan,100,26,true,false',
    'CHG-1018,true,2026-03-09T09:00:00Z,2026-03-09T14:30:00Z,rev-priya,NA,44,true,false',
    'CHG-1019,false,2026-03-09T09:30:00Z,2026-03-09T16:00:00Z,rev-alex,130,38,false,true',
    'CHG-1020,true,2026-03-09T11:15:00Z,2026-03-09T20:15:00Z,rev-sam,58,64,false,true',
    'CHG-1021,false,2026-03-09T14:00:00Z,2026-03-10T09:00:00Z,rev-priya,88,29,true,false',
    'CHG-1022,true,2026-03-10T08:40:00Z,2026-03-10T15:40:00Z,rev-alex,62,46,true,false',
    'CHG-1023,false,2026-03-10T10:20:00Z,2026-03-10T15:50:00Z,rev-omar,92,31,NA,false',
    'CHG-1024,true,2026-03-10T13:10:00Z,2026-03-11T09:40:00Z,rev-priya,54,51,true,unknown',
    'CHG-1025,,2026-03-10T15:00:00Z,2026-03-11T10:30:00Z,rev-sam,75,35,true,false',
    'CHG-1026,false,2026-03-11T09:05:00Z,2026-03-11T14:35:00Z,rev-alex,102,27,true,false',
    'CHG-1027,true,2026-03-11T10:30:00Z,2026-03-11T18:00:00Z,rev-mei,68,49,true,false',
    'CHG-1028,false,2026-03-11T14:00:00Z,2026-03-11T11:30:00Z,rev-priya,96,33,true,false',
    'CHG-1029,true,2026-03-11T15:20:00Z,2026-03-12T10:20:00Z,rev-alex,44,41,true,false',
    'CHG-1030,false,2026-03-12T08:55:00Z,,,98,,false,',
    'CHG-1031,true,2026-03-12T09:40:00Z,2026-03-12T16:40:00Z,rev-priya,52,54,true,true',
    'CHG-1032,false,2026-03-12T11:30:00Z,2026-03-12T17:30:00Z,rev-sam,112,36,true,false',
    'CHG-1033,true,2026-03-12T14:15:00Z,2026-03-13T09:45:00Z,rev-alex,66,47,false,false',
    'CHG-1034,false,2026-03-13T08:30:00Z,2026-03-13T13:00:00Z,rev-omar,84,24,true,false',
    'CHG-1035,true,2026-03-13T10:00:00Z,,,59,,false,',
    'CHG-1036,false,2026-03-13T11:15:00Z,,,108,,false,'
  ].join('\n') + '\n';

  return {
    SYNTHETIC_METADATA: SYNTHETIC_METADATA,
    SYNTHETIC_CSV: SYNTHETIC_CSV
  };
});
