import { isSingleAdjacentSwap, osaDistance } from './distance';

export const MAX_QUERY_LENGTH = 120;

const FULL_CIN_RE = /^U\d{5}[A-Z]{2}\d{4}(?:PTC|PLC)\d{6}$/;

export interface CleanedInput {
  readonly value: string;
  readonly truncated: boolean;
  readonly originalLength: number;
}

export interface SuffixClassification {
  readonly canonical: 'private' | 'limited' | 'india' | 'co' | 'and' | 'ms';
  readonly wasTypo: boolean;
}

export interface NormalizedText {
  readonly full: string;
  readonly core: string;
  readonly compactCore: string;
  readonly tokens: readonly string[];
  readonly coreTokens: readonly string[];
  readonly legalSuffix: 'private' | 'limited' | null;
  readonly hasSuffixTypo: boolean;
}

/** Trim, collapse internal whitespace, and cap length cleanly. */
export function cleanInput(raw: string): CleanedInput {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed.length > MAX_QUERY_LENGTH) {
    return {
      value: collapsed.slice(0, MAX_QUERY_LENGTH).trim(),
      truncated: true,
      originalLength: collapsed.length,
    };
  }
  return {
    value: collapsed,
    truncated: false,
    originalLength: collapsed.length,
  };
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\bm\s*[/.]\s*s\.?(?=\s|$)/gi, ' ms ')
    .replace(/[().,\-/]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Classifies legal suffix tokens (including abbreviations and common typos),
 * `india`, and common business fillers (`co`, `and`, `m/s`).
 * `india` is matched exact-only so `infra` (OSA distance 2) is never stripped.
 */
export function classifySuffixToken(token: string): SuffixClassification | null {
  switch (token) {
    case 'private':
    case 'pvt':
      return { canonical: 'private', wasTypo: false };
    case 'limited':
    case 'ltd':
      return { canonical: 'limited', wasTypo: false };
    case 'india':
      return { canonical: 'india', wasTypo: false };
    case 'co':
      return { canonical: 'co', wasTypo: false };
    case 'and':
      return { canonical: 'and', wasTypo: false };
    case 'ms':
      return { canonical: 'ms', wasTypo: false };
    case 'prvt':
      return { canonical: 'private', wasTypo: true };
    case 'lmtd':
      return { canonical: 'limited', wasTypo: true };
    default:
      break;
  }

  if (isSingleAdjacentSwap(token, 'pvt')) {
    return { canonical: 'private', wasTypo: true };
  }
  if (isSingleAdjacentSwap(token, 'ltd')) {
    return { canonical: 'limited', wasTypo: true };
  }
  if (Math.abs(token.length - 7) <= 1) {
    if (osaDistance(token, 'private') <= 1) {
      return { canonical: 'private', wasTypo: true };
    }
    if (osaDistance(token, 'limited') <= 1) {
      return { canonical: 'limited', wasTypo: true };
    }
  }
  return null;
}

export function normalizeText(text: string): NormalizedText {
  const rawTokens = tokenize(text);
  const fullTokens: string[] = [];
  const coreTokens: string[] = [];
  let legalSuffix: 'private' | 'limited' | null = null;
  let hasSuffixTypo = false;

  for (const token of rawTokens) {
    const suffix = classifySuffixToken(token);
    if (suffix) {
      fullTokens.push(suffix.canonical);
      if (suffix.canonical === 'private') {
        legalSuffix = 'private';
      } else if (suffix.canonical === 'limited' && legalSuffix === null) {
        legalSuffix = 'limited';
      }
      if (suffix.wasTypo) hasSuffixTypo = true;
    } else {
      fullTokens.push(token);
      coreTokens.push(token);
    }
  }

  const core = coreTokens.join(' ');
  return {
    full: fullTokens.join(' '),
    core,
    compactCore: coreTokens.join(''),
    tokens: rawTokens,
    coreTokens,
    legalSuffix,
    hasSuffixTypo,
  };
}

export function normalizeCin(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]+/g, '');
}

export function isFullCin(normalizedCin: string): boolean {
  return FULL_CIN_RE.test(normalizedCin);
}

export function isCinLikeQuery(raw: string): boolean {
  const compact = normalizeCin(raw);
  if (isFullCin(compact)) return true;
  if (!/^[UL]/.test(compact)) return false;
  return /^[A-Z0-9]+$/.test(compact) && compact.length >= 10 && /\d/.test(compact);
}
