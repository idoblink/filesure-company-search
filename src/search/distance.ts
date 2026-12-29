export interface CinCharDiff {
  readonly position: number;
  readonly queryChar: string;
  readonly candidateChar: string;
}

/** True iff `a` and `b` differ by exactly one adjacent character swap. */
export function isSingleAdjacentSwap(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  const diffs: number[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      diffs.push(i);
      if (diffs.length > 2) return false;
    }
  }
  return (
    diffs.length === 2 &&
    diffs[1] === diffs[0] + 1 &&
    a[diffs[0]] === b[diffs[1]] &&
    a[diffs[1]] === b[diffs[0]]
  );
}

/** Optimal string alignment (restricted Damerau-Levenshtein) distance. */
export function osaDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }

  return dp[m][n];
}

/**
 * Returns the edit distance if `typed` fuzzily matches `stored` under the spec's
 * length-tiered rule (governed by `Math.min(typed.length, stored.length)`):
 * - length <= 4: exact (0) or 1 adjacent swap only
 * - length 5..8: OSA distance <= 1
 * - length >= 9: OSA distance <= 2
 * Returns `null` if outside tolerance.
 */
export function fuzzyTokenDistance(typed: string, stored: string): number | null {
  if (typed === stored) return 0;
  const minLen = Math.min(typed.length, stored.length);

  if (minLen <= 4) {
    return isSingleAdjacentSwap(typed, stored) ? 1 : null;
  }

  const maxDistance = minLen <= 8 ? 1 : 2;
  if (Math.abs(typed.length - stored.length) > maxDistance) return null;

  const dist = osaDistance(typed, stored);
  return dist <= maxDistance ? dist : null;
}

/**
 * Allows a single OSA edit (insert, delete, double, replace, or swap) on short
 * words (`minLen` 3..4) ONLY when at least one other query token already matched
 * cleanly by exact or prefix match.
 */
export function anchoredShortTokenDistance(typed: string, stored: string): number | null {
  if (typed === stored) return 0;
  const minLen = Math.min(typed.length, stored.length);
  if (minLen < 3 || minLen > 4) return null;
  if (Math.abs(typed.length - stored.length) > 1) return null;
  const dist = osaDistance(typed, stored);
  return dist <= 1 ? dist : null;
}

/** Character-by-character positions where two same-length (or near-length) CINs differ. */
export function describeCinDifferences(
  queryCin: string,
  candidateCin: string,
): CinCharDiff[] {
  const diffs: CinCharDiff[] = [];
  const maxLen = Math.max(queryCin.length, candidateCin.length);
  for (let i = 0; i < maxLen; i++) {
    const q = queryCin[i] ?? '';
    const c = candidateCin[i] ?? '';
    if (q !== c) {
      diffs.push({ position: i + 1, queryChar: q, candidateChar: c });
    }
  }
  return diffs;
}
