// @layer unit. S13 R6, AC6: the outlier verdict against the old ArchiveMath and PgWritesTests cases.
import { describe, expect, it } from 'vitest';
import { median, outlierVerdict } from './outlier.ts';

describe('outlier verdict', () => {
  it('the old ArchiveMath and PgWritesTests outlier cases, the even-count median and the zero-MAD fallback to the mean deviation give the old verdicts', () => {
    // ArchiveMath.cs:39-50: an empty set is 0, an odd count the middle, an even count the mean of the two middle values.
    expect([median([]), median([3, 1, 2]), median([4, 1, 3, 2])]).toEqual([0, 2, 2.5]);
    // PgWritesTests.cs:351: five settled ratios of 2 (TotalBefore 1, TotalAfter 3), then 51 (TotalAfter 101) rejects.
    expect(outlierVerdict([2, 2, 2, 2, 2], 51)).toEqual({ outlier: true, median: 2 });
    // PgWritesTests.cs:389: the accepted 3-after rung (ratio 2) against the same history is no outlier.
    expect(outlierVerdict([2, 2, 2, 2, 2], 2)).toEqual({ outlier: false });
    // PgWritesTests.cs:424-425: a history of one sample (< OutlierMinHistory 5) never rejects.
    expect(outlierVerdict([2], 1)).toEqual({ outlier: false });
    // ArchiveMath.cs:71-74: a median at or below 0 never rejects.
    expect(outlierVerdict([0, 0, 0, 1, 1], 100)).toEqual({ outlier: false });
    // ArchiveMath.cs:78-81: MAD > 0. History 1..5, median 3, MAD 1: |0.6745 (9 - 3) / 1| = 4.05 rejects, 8 gives 3.37.
    expect(outlierVerdict([1, 2, 3, 4, 5], 9)).toEqual({ outlier: true, median: 3 });
    expect(outlierVerdict([1, 2, 3, 4, 5], 8)).toEqual({ outlier: false });
    // ArchiveMath.cs:83-87: MAD 0, mean deviation > 0. History [2,2,2,2,7]: median 2, MAD 0, mean AD 1:
    // |0.7979 (6.5 - 2) / 1| = 3.59 rejects, 6.3 gives 3.43.
    expect(outlierVerdict([2, 2, 2, 2, 7], 6.5)).toEqual({ outlier: true, median: 2 });
    expect(outlierVerdict([2, 2, 2, 2, 7], 6.3)).toEqual({ outlier: false });
    // ArchiveMath.cs:89: a flat history judges by factor 5 either way.
    expect(outlierVerdict([2, 2, 2, 2, 2], 10)).toEqual({ outlier: false });
    expect(outlierVerdict([2, 2, 2, 2, 2], 10.1)).toEqual({ outlier: true, median: 2 });
    expect(outlierVerdict([2, 2, 2, 2, 2], 0.39)).toEqual({ outlier: true, median: 2 });
  });
});
