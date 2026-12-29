import { describe, expect, it } from 'vitest';
import { formatExactInr, formatIncorporatedDate, matchTone, statusSlug } from './format';
import { buildUrlSearch, readUrlState } from './urlState';

describe('urlState', () => {
  it('round-trips query and filters cleanly', () => {
    const search = buildUrlSearch({
      query: 'Lotusfield Healthcare',
      state: 'Rajasthan',
      status: 'Active',
    });
    expect(readUrlState(search)).toEqual({
      query: 'Lotusfield Healthcare',
      state: 'Rajasthan',
      status: 'Active',
    });
  });

  it('omits empty values from the query string', () => {
    expect(buildUrlSearch({ query: '   ', state: '', status: '' })).toBe('');
    expect(buildUrlSearch({ query: 'Manthan', state: '', status: 'Active' })).toBe(
      '?q=Manthan&status=Active',
    );
  });
});

describe('format helpers', () => {
  it('formats ISO dates without timezone drift', () => {
    expect(formatIncorporatedDate('1997-10-23')).toBe('23 Oct 1997');
    expect(formatIncorporatedDate('2024-01-05')).toBe('5 Jan 2024');
    expect(formatIncorporatedDate('invalid')).toBe('invalid');
  });

  it('formats exact INR amounts, status slugs, and match tones', () => {
    expect(formatExactInr(42900000)).toBe('₹4,29,00,000');
    expect(statusSlug('Under Liquidation')).toBe('under-liquidation');
    expect(statusSlug('Strike Off')).toBe('strike-off');
    expect(matchTone('exact-cin')).toBe('exact');
    expect(matchTone('near-cin')).toBe('near-cin');
    expect(matchTone('fuzzy')).toBe('fuzzy');
    expect(matchTone('former-name')).toBe('former');
  });
});
