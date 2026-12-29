import type { Company } from '../data/types';
import {
  anchoredShortTokenDistance,
  describeCinDifferences,
  fuzzyTokenDistance,
  osaDistance,
} from './distance';
import {
  cleanInput,
  isCinLikeQuery,
  normalizeCin,
  normalizeText,
} from './normalize';
import type {
  IndexedCompany,
  SearchFilters,
  SearchIndex,
  SearchResponse,
  SearchResultItem,
} from './types';

export const MAX_NEAR_CIN_RESULTS = 5;
const MAX_NEAR_CIN_DISTANCE = 2;

const DEFAULT_SUGGESTIONS: readonly string[] = [
  'Check spelling or try fewer words.',
  'Try searching by CIN (e.g. U16488TG1997PTC100685).',
  'Try a known company name (e.g. Manthan Logistics, Bluepeak Software).',
];

export function createSearchIndex(companies: readonly Company[]): SearchIndex {
  return companies.map((company) => ({
    company,
    cinUpper: company.companyNumber.toUpperCase(),
    nameNorm: normalizeText(company.name),
    oldNameNorm: company.oldName ? normalizeText(company.oldName) : null,
  }));
}

export function formatPaidUpCapitalInr(amount: number): string {
  if (amount >= 10_000_000) {
    return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  }
  if (amount >= 100_000) {
    return `₹${(amount / 100_000).toFixed(2)} L`;
  }
  return `₹${amount.toLocaleString('en-IN')}`;
}

function matchesFilters(company: Company, filters: SearchFilters): boolean {
  if (filters.state && company.state !== filters.state) return false;
  if (filters.status && company.status !== filters.status) return false;
  return true;
}

function compareResults(
  a: SearchResultItem,
  b: SearchResultItem,
  preferredSuffix: 'private' | 'limited' | null,
): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.kind === 'core-name' && b.kind === 'core-name' && preferredSuffix) {
    const aMatches = a.company.name.toLowerCase().includes(preferredSuffix === 'private' ? 'private limited' : 'limited')
      && !(preferredSuffix === 'limited' && a.company.name.toLowerCase().includes('private limited'));
    const bMatches = b.company.name.toLowerCase().includes(preferredSuffix === 'private' ? 'private limited' : 'limited')
      && !(preferredSuffix === 'limited' && b.company.name.toLowerCase().includes('private limited'));
    if (aMatches !== bMatches) return aMatches ? -1 : 1;
  }
  const nameCmp = a.company.name.localeCompare(b.company.name);
  if (nameCmp !== 0) return nameCmp;
  const stateCmp = a.company.state.localeCompare(b.company.state);
  if (stateCmp !== 0) return stateCmp;
  return a.company.companyNumber.localeCompare(b.company.companyNumber);
}

function applyFilters(
  candidates: readonly SearchResultItem[],
  filters: SearchFilters,
  preferredSuffix: 'private' | 'limited' | null = null,
): { results: SearchResultItem[]; totalMatchingQuery: number; hiddenByFilters: number } {
  const sorted = [...candidates].sort((a, b) => compareResults(a, b, preferredSuffix));
  const filtered = sorted.filter((item) => matchesFilters(item.company, filters));
  return {
    results: filtered,
    totalMatchingQuery: sorted.length,
    hiddenByFilters: sorted.length - filtered.length,
  };
}

interface TokenMatchOutcome {
  readonly kind: 'prefix' | 'fuzzy';
  readonly notes: string[];
  readonly fuzzyPairs: ReadonlyArray<{ readonly typed: string; readonly target: string }>;
  readonly maxDistance: number;
}

function buildTokenCaseMap(rawText: string): Map<string, string> {
  const map = new Map<string, string>();
  const rawTokens = rawText
    .replace(/\bm\s*[/.]\s*s\.?(?=\s|$)/gi, ' ')
    .replace(/[().,\-/]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of rawTokens) {
    const key = tok.toLowerCase();
    if (!map.has(key)) map.set(key, tok);
  }
  return map;
}

function formatCasedCore(rawText: string, coreTokens: readonly string[]): string {
  const cases = buildTokenCaseMap(rawText);
  return coreTokens.map((t) => cases.get(t) ?? t).join(' ');
}

function formatFuzzyReason(
  pairs: ReadonlyArray<{ readonly typed: string; readonly target: string }>,
  queryCases: Map<string, string>,
  targetCases: Map<string, string>,
  prefix = 'Close spelling: ',
): string {
  const formatted = pairs.map((p) => {
    const typedDisplay = queryCases.get(p.typed) ?? p.typed;
    const targetDisplay = targetCases.get(p.target) ?? p.target;
    return `"${typedDisplay}" → "${targetDisplay}"`;
  });
  return `${prefix}${formatted.join(', ')}`;
}

function matchTokensAgainst(
  queryTokens: readonly string[],
  targetTokens: readonly string[],
): TokenMatchOutcome | null {
  if (queryTokens.length === 0 || targetTokens.length === 0) return null;

  let anchoredCount = 0;
  const unmatched: string[] = [];
  const notes: string[] = [];
  const fuzzyPairs: Array<{ typed: string; target: string }> = [];

  // Pass 1: exact and prefix matches (count anchors for short-word typo allowance)
  for (const qt of queryTokens) {
    if (targetTokens.includes(qt)) {
      anchoredCount++;
      continue;
    }

    const prefixHit = targetTokens.find((tt) => tt.startsWith(qt));
    if (prefixHit) {
      anchoredCount++;
      notes.push(`"${qt}" → ${prefixHit}`);
      continue;
    }

    unmatched.push(qt);
  }

  if (unmatched.length === 0) {
    return {
      kind: 'prefix',
      notes,
      fuzzyPairs,
      maxDistance: 0,
    };
  }

  // Pass 2: fuzzy matches on remaining tokens. Allow 1 edit on short words (3..4)
  // only when at least one other query token already matched cleanly.
  let maxDistance = 0;
  for (const qt of unmatched) {
    let bestToken: string | null = null;
    let bestDist = Infinity;
    for (const tt of targetTokens) {
      let dist = fuzzyTokenDistance(qt, tt);
      if (dist === null && anchoredCount >= 1) {
        dist = anchoredShortTokenDistance(qt, tt);
      }
      if (dist !== null && dist > 0 && dist < bestDist) {
        bestDist = dist;
        bestToken = tt;
      }
    }

    if (bestToken === null) return null;
    if (bestDist > maxDistance) maxDistance = bestDist;
    notes.push(`"${qt}" → ${bestToken}`);
    fuzzyPairs.push({ typed: qt, target: bestToken });
  }

  return {
    kind: 'fuzzy',
    notes,
    fuzzyPairs,
    maxDistance,
  };
}

function scoreCompanyForNameQuery(
  entry: IndexedCompany,
  queryNorm: ReturnType<typeof normalizeText>,
  rawCompactUpper: string,
  effectiveQuery: string,
  queryCases: Map<string, string>,
): SearchResultItem | null {
  const { company, nameNorm, oldNameNorm } = entry;
  const suffixNote = queryNorm.hasSuffixTypo ? ' (ignored misspelt suffix)' : '';

  // 1. Exact full normalized name match (after abbreviation expansion)
  if (!queryNorm.hasSuffixTypo && nameNorm.full === queryNorm.full) {
    return {
      company,
      kind: 'exact-name',
      tier: 1,
      reason: 'Exact name',
      matchedField: 'name',
      isExact: true,
    };
  }

  // 2. Core name match (ignores India / (India) / legal suffixes / suffix typos)
  if (nameNorm.core === queryNorm.core) {
    return {
      company,
      kind: 'core-name',
      tier: 2,
      reason: `Matches ignoring legal suffix / India${suffixNote}`,
      matchedField: 'name',
      isExact: false,
    };
  }

  // 3. Compact spacing match on current name (e.g. "Blue Peak Software", "Bluepeakinfra")
  if (queryNorm.compactCore.length > 0 && nameNorm.compactCore === queryNorm.compactCore) {
    return {
      company,
      kind: 'compact-name',
      tier: 3,
      reason: `Matches ignoring spacing${suffixNote}`,
      matchedField: 'name',
      isExact: false,
    };
  }

  // 4. Former name match (exact, core, or compact)
  if (oldNameNorm) {
    if (
      oldNameNorm.full === queryNorm.full ||
      oldNameNorm.core === queryNorm.core
    ) {
      return {
        company,
        kind: 'former-name',
        tier: 4,
        reason: `Formerly: ${company.oldName}`,
        matchedField: 'oldName',
        isExact: false,
      };
    }

    if (
      queryNorm.compactCore.length > 0 &&
      oldNameNorm.compactCore === queryNorm.compactCore
    ) {
      return {
        company,
        kind: 'former-compact-name',
        tier: 4,
        reason: `Formerly: ${company.oldName} (ignoring spacing)`,
        matchedField: 'oldName',
        isExact: false,
      };
    }
  }

  // 5. Partial numeric / CIN fragment match (length >= 4)
  if (rawCompactUpper.length >= 4 && entry.cinUpper.includes(rawCompactUpper)) {
    return {
      company,
      kind: 'cin-fragment',
      tier: 5,
      reason: `CIN contains "${rawCompactUpper}"`,
      matchedField: 'companyNumber',
      isExact: false,
    };
  }

  // 6. Token / prefix match on current name or old name
  const nameTokenMatch = matchTokensAgainst(queryNorm.coreTokens, nameNorm.coreTokens);
  if (nameTokenMatch && nameTokenMatch.kind === 'prefix') {
    return {
      company,
      kind: 'token-prefix',
      tier: 6,
      reason:
        nameTokenMatch.notes.length > 0
          ? `Prefix match (${nameTokenMatch.notes.join(', ')})`
          : 'Matches name terms',
      matchedField: 'name',
      isExact: false,
    };
  }

  if (oldNameNorm) {
    const oldTokenMatch = matchTokensAgainst(
      queryNorm.coreTokens,
      oldNameNorm.coreTokens,
    );
    if (oldTokenMatch && oldTokenMatch.kind === 'prefix') {
      return {
        company,
        kind: 'token-prefix',
        tier: 6,
        reason: `Formerly: ${company.oldName}`,
        matchedField: 'oldName',
        isExact: false,
      };
    }
  }

  // 7. Compact-core prefix match (length >= 4, e.g. "Blue Peak" -> "Bluepeak Software")
  if (
    queryNorm.compactCore.length >= 4 &&
    nameNorm.compactCore.startsWith(queryNorm.compactCore)
  ) {
    return {
      company,
      kind: 'compact-prefix',
      tier: 7,
      reason: 'Prefix match ignoring spacing',
      matchedField: 'name',
      isExact: false,
    };
  }
  if (
    oldNameNorm &&
    queryNorm.compactCore.length >= 4 &&
    oldNameNorm.compactCore.startsWith(queryNorm.compactCore)
  ) {
    return {
      company,
      kind: 'compact-prefix',
      tier: 7,
      reason: `Formerly: ${company.oldName} (prefix ignoring spacing)`,
      matchedField: 'oldName',
      isExact: false,
    };
  }

  // 8. Fuzzy token match on current name or old name
  if (nameTokenMatch && nameTokenMatch.kind === 'fuzzy') {
    const targetCases = buildTokenCaseMap(company.name);
    return {
      company,
      kind: 'fuzzy',
      tier: 8,
      reason: formatFuzzyReason(nameTokenMatch.fuzzyPairs, queryCases, targetCases),
      matchedField: 'name',
      isExact: false,
      editDistance: nameTokenMatch.maxDistance,
    };
  }

  if (oldNameNorm) {
    const oldFuzzy = matchTokensAgainst(queryNorm.coreTokens, oldNameNorm.coreTokens);
    if (oldFuzzy && oldFuzzy.kind === 'fuzzy') {
      const oldCases = buildTokenCaseMap(company.oldName);
      return {
        company,
        kind: 'fuzzy',
        tier: 8,
        reason: formatFuzzyReason(
          oldFuzzy.fuzzyPairs,
          queryCases,
          oldCases,
          'Close spelling (former name): ',
        ),
        matchedField: 'oldName',
        isExact: false,
        editDistance: oldFuzzy.maxDistance,
      };
    }
  }

  // 9. Compact-core fuzzy match: handles spacing difference + 1 typo
  // (e.g. "Blue Peak Sofware", "Bluepeaksoftwre"). Capped at OSA distance 1 so
  // a single typo on "Manthan" (e.g. "Manohan Foods", d=2 from "Aarohan Foods")
  // can never bridge the distance-3 gap between "Aarohan" and "Manthan".
  if (queryNorm.compactCore.length >= 6) {
    if (Math.abs(queryNorm.compactCore.length - nameNorm.compactCore.length) <= 1) {
      const nameCompactDist = osaDistance(
        queryNorm.compactCore,
        nameNorm.compactCore,
      );
      if (nameCompactDist === 1) {
        const typedCore = formatCasedCore(effectiveQuery, queryNorm.coreTokens);
        const targetCore = formatCasedCore(company.name, nameNorm.coreTokens);
        return {
          company,
          kind: 'fuzzy',
          tier: 8,
          reason: `Close spelling: "${typedCore}" → "${targetCore}"`,
          matchedField: 'name',
          isExact: false,
          editDistance: nameCompactDist,
        };
      }
    }

    if (
      oldNameNorm &&
      Math.abs(queryNorm.compactCore.length - oldNameNorm.compactCore.length) <= 1
    ) {
      const oldCompactDist = osaDistance(
        queryNorm.compactCore,
        oldNameNorm.compactCore,
      );
      if (oldCompactDist === 1) {
        const typedCore = formatCasedCore(effectiveQuery, queryNorm.coreTokens);
        const oldCore = formatCasedCore(company.oldName, oldNameNorm.coreTokens);
        return {
          company,
          kind: 'fuzzy',
          tier: 8,
          reason: `Close spelling (former name): "${typedCore}" → "${oldCore}"`,
          matchedField: 'oldName',
          isExact: false,
          editDistance: oldCompactDist,
        };
      }
    }
  }

  return null;
}

function searchByCin(
  index: SearchIndex,
  rawQuery: string,
  effectiveQuery: string,
  truncated: boolean,
  filters: SearchFilters,
): SearchResponse {
  const queryCin = normalizeCin(effectiveQuery);

  // 1. Exact CIN match
  const exact = index.find((entry) => entry.cinUpper === queryCin);
  if (exact) {
    const { results, totalMatchingQuery, hiddenByFilters } = applyFilters(
      [
        {
          company: exact.company,
          kind: 'exact-cin',
          tier: 0,
          reason: 'Exact CIN match',
          matchedField: 'companyNumber',
          isExact: true,
        },
      ],
      filters,
    );
    return {
      mode: 'cin-exact',
      query: rawQuery,
      effectiveQuery,
      truncated,
      results,
      totalMatchingQuery,
      hiddenByFilters,
      message:
        hiddenByFilters > 0
          ? '1 matching company is hidden by the active filters.'
          : undefined,
      suggestions: hiddenByFilters > 0 ? ['Clear active state/status filters.'] : [],
    };
  }

  // 2. Near-miss CIN search: keep ONLY candidates at the smallest distance <= 2, capped
  let minDistance = Infinity;
  const closest: Array<{ entry: IndexedCompany; distance: number }> = [];

  for (const entry of index) {
    if (Math.abs(entry.cinUpper.length - queryCin.length) > MAX_NEAR_CIN_DISTANCE) {
      continue;
    }
    const distance = osaDistance(queryCin, entry.cinUpper);
    if (distance > MAX_NEAR_CIN_DISTANCE) continue;

    if (distance < minDistance) {
      minDistance = distance;
      closest.length = 0;
      closest.push({ entry, distance });
    } else if (distance === minDistance) {
      closest.push({ entry, distance });
    }
  }

  if (closest.length === 0) {
    return {
      mode: 'cin-miss',
      query: rawQuery,
      effectiveQuery,
      truncated,
      results: [],
      totalMatchingQuery: 0,
      hiddenByFilters: 0,
      message:
        'No exact or close CIN found. Expected format: U + 5 digits + 2-letter state + 4-digit year + PTC/PLC + 6 digits.',
      suggestions: [
        'Double-check the 21-character company number (CIN).',
        'Try searching by company name or former name instead.',
      ],
    };
  }

  closest.sort((a, b) =>
    a.entry.company.companyNumber.localeCompare(b.entry.company.companyNumber),
  );

  const totalNearMatches = closest.length;
  const nearMatchesTruncated = totalNearMatches > MAX_NEAR_CIN_RESULTS;
  const capped = closest.slice(0, MAX_NEAR_CIN_RESULTS);

  const items: SearchResultItem[] = capped.map(({ entry, distance }) => {
    const diffs = describeCinDifferences(queryCin, entry.cinUpper);
    const charWord = distance === 1 ? 'character' : 'characters';
    return {
      company: entry.company,
      kind: 'near-cin',
      tier: 1,
      reason: `Closest CIN (not an exact match — ${distance} ${charWord} differs)`,
      matchedField: 'companyNumber',
      isExact: false,
      editDistance: distance,
      cinDiffs: diffs,
    };
  });

  const { results, totalMatchingQuery, hiddenByFilters } = applyFilters(items, filters);
  return {
    mode: 'cin-near',
    query: rawQuery,
    effectiveQuery,
    truncated,
    results,
    totalMatchingQuery,
    hiddenByFilters,
    totalNearMatches,
    nearMatchesTruncated,
    message: `No exact CIN match for "${queryCin}". Showing the closest CIN${totalNearMatches === 1 ? '' : 's'} (not an exact match) — please verify the number.`,
    suggestions: ['Verify each digit of the CIN before relying on this result.'],
  };
}

export function searchCompanies(
  index: SearchIndex,
  rawQuery: string,
  filters: SearchFilters = {},
): SearchResponse {
  const cleaned = cleanInput(rawQuery);
  const { value: effectiveQuery, truncated } = cleaned;

  // Empty / whitespace browse view
  if (effectiveQuery === '') {
    const browseItems: SearchResultItem[] = index.map(({ company }) => ({
      company,
      kind: 'browse',
      tier: 0,
      reason: 'All companies',
      matchedField: 'none',
      isExact: false,
    }));
    const { results, totalMatchingQuery, hiddenByFilters } = applyFilters(
      browseItems,
      filters,
    );
    return {
      mode: 'browse',
      query: rawQuery,
      effectiveQuery,
      truncated,
      results,
      totalMatchingQuery,
      hiddenByFilters,
      suggestions: [],
    };
  }

  // Punctuation-only query (no ASCII letters or digits)
  if (!/[a-zA-Z0-9]/.test(effectiveQuery)) {
    return {
      mode: 'empty-punctuation',
      query: rawQuery,
      effectiveQuery,
      truncated,
      results: [],
      totalMatchingQuery: 0,
      hiddenByFilters: 0,
      message: 'No searchable letters or digits were entered.',
      suggestions: [
        'Enter a company name (e.g. Manthan Logistics).',
        'Or enter a CIN (e.g. U16488TG1997PTC100685).',
      ],
    };
  }

  // CIN-like query mode
  if (isCinLikeQuery(effectiveQuery)) {
    return searchByCin(index, rawQuery, effectiveQuery, truncated, filters);
  }

  // Name / old_name / partial query mode
  const queryNorm = normalizeText(effectiveQuery);

  if (queryNorm.coreTokens.length === 0) {
    return {
      mode: 'generic-only',
      query: rawQuery,
      effectiveQuery,
      truncated,
      results: [],
      totalMatchingQuery: 0,
      hiddenByFilters: 0,
      message:
        'Words like "Private", "Limited", "Pvt", "Ltd", "Co", "M/s", "and", and "India" are too generic on their own.',
      suggestions: [
        'Include a distinctive company name (e.g. Yashodeep Agro).',
        'Or search directly by company number (CIN).',
      ],
    };
  }

  const rawCompactUpper = effectiveQuery.toUpperCase().replace(/[\s-]+/g, '');
  const queryCases = buildTokenCaseMap(effectiveQuery);
  const matches: SearchResultItem[] = [];
  for (const entry of index) {
    const scored = scoreCompanyForNameQuery(
      entry,
      queryNorm,
      rawCompactUpper,
      effectiveQuery,
      queryCases,
    );
    if (scored) matches.push(scored);
  }

  const { results, totalMatchingQuery, hiddenByFilters } = applyFilters(
    matches,
    filters,
    queryNorm.legalSuffix,
  );

  let message: string | undefined;
  let suggestions: readonly string[] = [];

  if (results.length === 0) {
    if (hiddenByFilters > 0) {
      message = `${hiddenByFilters} matching ${hiddenByFilters === 1 ? 'company is' : 'companies are'} hidden by the active filters.`;
      suggestions = ['Clear the state or status filter to see those matches.'];
    } else {
      message = `No companies matched "${effectiveQuery}".`;
      suggestions = DEFAULT_SUGGESTIONS;
    }
  }

  return {
    mode: 'name',
    query: rawQuery,
    effectiveQuery,
    truncated,
    results,
    totalMatchingQuery,
    hiddenByFilters,
    message,
    suggestions,
  };
}
