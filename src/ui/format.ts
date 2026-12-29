import type { MatchKind } from '../search/types';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Formats an ISO `YYYY-MM-DD` date into `23 Oct 1997` without timezone drift. */
export function formatIncorporatedDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = MONTHS[monthIdx];
  if (!monthName || day < 1 || day > 31) return iso;
  return `${day} ${monthName} ${year}`;
}

export function formatExactInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export type StatusSlug =
  | 'active'
  | 'amalgamated'
  | 'under-liquidation'
  | 'strike-off'
  | 'other';

export function statusSlug(status: string): StatusSlug {
  switch (status.toLowerCase()) {
    case 'active':
      return 'active';
    case 'amalgamated':
      return 'amalgamated';
    case 'under liquidation':
      return 'under-liquidation';
    case 'strike off':
      return 'strike-off';
    default:
      return 'other';
  }
}

export type MatchTone = 'exact' | 'close' | 'former' | 'fuzzy' | 'near-cin' | 'browse';

export function matchTone(kind: MatchKind): MatchTone {
  switch (kind) {
    case 'exact-cin':
    case 'exact-name':
      return 'exact';
    case 'near-cin':
      return 'near-cin';
    case 'fuzzy':
      return 'fuzzy';
    case 'former-name':
    case 'former-compact-name':
      return 'former';
    case 'browse':
      return 'browse';
    default:
      return 'close';
  }
}
