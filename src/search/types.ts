import type { Company } from '../data/types';
import type { CinCharDiff } from './distance';
import type { NormalizedText } from './normalize';

export interface SearchFilters {
  readonly state?: string;
  readonly status?: string;
}

export type SearchMode =
  | 'browse'
  | 'empty-punctuation'
  | 'generic-only'
  | 'cin-exact'
  | 'cin-near'
  | 'cin-miss'
  | 'name';

export type MatchKind =
  | 'browse'
  | 'exact-cin'
  | 'near-cin'
  | 'cin-fragment'
  | 'exact-name'
  | 'core-name'
  | 'compact-name'
  | 'former-name'
  | 'former-compact-name'
  | 'token-prefix'
  | 'compact-prefix'
  | 'fuzzy';

export interface SearchResultItem {
  readonly company: Company;
  readonly kind: MatchKind;
  readonly tier: number;
  readonly reason: string;
  readonly matchedField: 'name' | 'oldName' | 'companyNumber' | 'none';
  readonly isExact: boolean;
  readonly editDistance?: number;
  readonly cinDiffs?: readonly CinCharDiff[];
}

export interface SearchResponse {
  readonly mode: SearchMode;
  readonly query: string;
  readonly effectiveQuery: string;
  readonly truncated: boolean;
  readonly results: readonly SearchResultItem[];
  readonly totalMatchingQuery: number;
  readonly hiddenByFilters: number;
  readonly totalNearMatches?: number;
  readonly nearMatchesTruncated?: boolean;
  readonly message?: string;
  readonly suggestions: readonly string[];
}

export interface IndexedCompany {
  readonly company: Company;
  readonly cinUpper: string;
  readonly nameNorm: NormalizedText;
  readonly oldNameNorm: NormalizedText | null;
}

export type SearchIndex = readonly IndexedCompany[];
