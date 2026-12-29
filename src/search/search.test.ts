import { describe, expect, it } from 'vitest';
import companiesCsv from '../../public/data/companies.csv?raw';
import { parseCompaniesCsv } from '../data/csv';
import type { Company } from '../data/types';
import { fuzzyTokenDistance, isSingleAdjacentSwap, osaDistance } from './distance';
import { MAX_QUERY_LENGTH, normalizeText } from './normalize';
import {
  MAX_NEAR_CIN_RESULTS,
  createSearchIndex,
  formatPaidUpCapitalInr,
  searchCompanies,
} from './search';

const companies = parseCompaniesCsv(companiesCsv);
const index = createSearchIndex(companies);
const cins = (response: ReturnType<typeof searchCompanies>) =>
  response.results.map((r) => r.company.companyNumber);

describe('distance & normalization helpers', () => {
  it('computes OSA distance including adjacent transpositions as cost 1', () => {
    expect(osaDistance('agro', 'argo')).toBe(1);
    expect(osaDistance('yashodep', 'yashodeep')).toBe(1);
    expect(osaDistance('aarohan', 'manthan')).toBe(3);
    expect(isSingleAdjacentSwap('agro', 'argo')).toBe(true);
    expect(isSingleAdjacentSwap('agro', 'agox')).toBe(false);
    expect(isSingleAdjacentSwap('agro', 'agros')).toBe(false);
  });

  it('bounds fuzzy token distance using the shorter of typed and stored word length', () => {
    // Length <= 4: exact or 1 adjacent swap only
    expect(fuzzyTokenDistance('argo', 'agro')).toBe(1);
    expect(fuzzyTokenDistance('axro', 'agro')).toBeNull();
    expect(fuzzyTokenDistance('agros', 'agro')).toBeNull();
    // Short typed word against longer stored word uses typed length (4 -> no sub)
    expect(fuzzyTokenDistance('infr', 'infra')).toBeNull();
    // Length 5-8: OSA <= 1
    expect(fuzzyTokenDistance('trding', 'trading')).toBe(1);
    expect(fuzzyTokenDistance('aarohan', 'manthan')).toBeNull();
    // Length >= 9: OSA <= 2 (both typed=9, stored=10)
    expect(fuzzyTokenDistance('sahydriya', 'sahyadriya')).toBe(1);
    // Typed length 8 (limit 1) vs stored length 9 (limit 2): min=8 -> limit 1
    expect(fuzzyTokenDistance('yashdep', 'yashodeep')).toBeNull();
    expect(fuzzyTokenDistance('yashodep', 'yashodeep')).toBe(1);
  });

  it('normalizes abbreviations, parentheses, and misspelt legal suffixes without stripping infra', () => {
    const a = normalizeText('Parvatiya Trading (India) Private Limited');
    const b = normalizeText('Parvatiya Trading India Pvt Ltd');
    expect(a.full).toBe(b.full);
    expect(a.core).toBe('parvatiya trading');
    expect(b.core).toBe('parvatiya trading');

    const c = normalizeText('Yashodeep Agro Privte Limted');
    expect(c.core).toBe('yashodeep agro');
    expect(c.hasSuffixTypo).toBe(true);

    const d = normalizeText('Bluepeak Infra Limited');
    expect(d.core).toBe('bluepeak infra');
    expect(d.compactCore).toBe('bluepeakinfra');
  });

  it('adds zero false positives for short-word adjacent swaps across the entire CSV vocabulary', () => {
    const words = new Set<string>();
    for (const c of companies) {
      for (const field of [c.name, c.oldName]) {
        if (!field) continue;
        for (const w of field.toLowerCase().replace(/[()]/g, '').split(/\s+/)) {
          if (w) words.add(w);
        }
      }
    }
    const list = [...words];
    const collisions: Array<[string, string]> = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (isSingleAdjacentSwap(list[i], list[j])) collisions.push([list[i], list[j]]);
      }
    }
    expect(collisions).toEqual([]);
  });
});

describe('searchCompanies (AGENTS.md cases 1–23)', () => {
  it('case 1: exact CIN match', () => {
    const res = searchCompanies(index, 'U16488TG1997PTC100685');
    expect(res.mode).toBe('cin-exact');
    expect(cins(res)).toEqual(['U16488TG1997PTC100685']);
    expect(res.results[0].isExact).toBe(true);
    expect(res.results[0].reason).toMatch(/exact cin/i);
  });

  it('case 2: normalized lowercase/hyphenated CIN match', () => {
    const res = searchCompanies(index, 'u16488tg-1997-ptc-100685');
    expect(res.mode).toBe('cin-exact');
    expect(cins(res)).toEqual(['U16488TG1997PTC100685']);
    expect(res.results[0].isExact).toBe(true);
  });

  it('case 3: off-by-one CIN returns closest match clearly labelled NOT exact', () => {
    const res = searchCompanies(index, 'U16488TG1997PTC100686');
    expect(res.mode).toBe('cin-near');
    expect(cins(res)).toEqual(['U16488TG1997PTC100685']);
    expect(res.results[0].isExact).toBe(false);
    expect(res.results[0].editDistance).toBe(1);
    expect(res.results[0].reason).toMatch(/not an exact match/i);
    expect(res.results[0].cinDiffs?.length).toBeGreaterThan(0);
  });

  it('case 4: completely non-matching CIN returns 0 rows with format guidance', () => {
    const res = searchCompanies(index, 'U00000XX0000PTC000000');
    expect(res.mode).toBe('cin-miss');
    expect(res.results).toHaveLength(0);
    expect(res.message).toMatch(/CIN/i);
  });

  it('case 5: partial numeric CIN fragment match', () => {
    const res = searchCompanies(index, '100685');
    expect(cins(res)).toEqual(['U16488TG1997PTC100685']);
    expect(res.results[0].reason).toMatch(/100685/);
  });

  it('case 6: Lotusfield Healthcare Pvt Ltd expands abbreviation and ranks current above former', () => {
    const res = searchCompanies(index, 'Lotusfield Healthcare Pvt Ltd');
    expect(cins(res)).toEqual([
      'U90022DL2017PTC126578',
      'U95186RJ1992PTC115207',
      'U60065GJ2012PTC149868',
    ]);
    expect(res.results[0].matchedField).toBe('name');
    expect(res.results[1].matchedField).toBe('oldName');
    expect(res.results[2].matchedField).toBe('oldName');
    expect(res.results[1].reason).toMatch(/formerly/i);
  });

  it('case 7: Harbourly Electricals Private Limited returns 4 current then 3 former-name', () => {
    const res = searchCompanies(index, 'Harbourly Electricals Private Limited');
    expect(res.results).toHaveLength(7);
    expect(res.results[0].company.companyNumber).toBe('U78609RJ2019PTC145210');
    expect(res.results.slice(0, 4).every((r) => r.matchedField === 'name')).toBe(true);
    expect(cins(res).slice(0, 4)).toEqual([
      'U78609RJ2019PTC145210',
      'U35672MH2006PTC114659',
      'U53661WB1995PLC121783',
      'U51316GJ2005PLC151786',
    ]);
    expect(res.results.slice(4).every((r) => r.matchedField === 'oldName')).toBe(true);
    expect(new Set(cins(res).slice(4))).toEqual(
      new Set([
        'U16488TG1997PTC100685',
        'U80635KL2019PTC169733',
        'U24342WB1990PLC180556',
      ]),
    );
  });

  it('case 8: Parvatiya Trading India matches (India) variant', () => {
    const res = searchCompanies(index, 'Parvatiya Trading India');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U77625KA1992PTC100548',
        'U42326GJ1987PTC107946',
        'U32060KA1993PTC130414',
        'U77445KL2011PTC134935',
        'U89253WB2024PTC177131',
      ]),
    );
  });

  it('case 9: duplicate pair separated cleanly under state + status filters', () => {
    const res = searchCompanies(index, 'Manthan Logistics Private Limited', {
      state: 'Telangana',
      status: 'Active',
    });
    expect(new Set(cins(res))).toEqual(
      new Set(['U16488TG1997PTC100685', 'U98736TG2000PTC157129']),
    );
    expect(res.hiddenByFilters).toBe(5);
  });

  it('case 10: Aarohan Agro never matches Manthan Agro (distance 3 guardrail)', () => {
    const res = searchCompanies(index, 'Aarohan Agro');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U62177TG1996PTC124660',
        'U84883GJ2013PLC125071',
        'U67246MH2007PTC135483',
      ]),
    );
    expect(res.results.some((r) => /manthan/i.test(r.company.name))).toBe(false);
  });

  it('case 11: Yashodep Agro fuzzy-matches all 7 Yashodeep Agro companies', () => {
    const res = searchCompanies(index, 'Yashodep Agro');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U80156RJ2000PTC102055',
        'U43645GJ2005PLC112878',
        'U58233WB1995PTC123153',
        'U20269DL1985PTC126715',
        'U54185TN2012PLC152745',
        'U49764DL2015PTC170829',
        'U88446RJ1997PTC180419',
      ]),
    );
    expect(res.results.every((r) => r.kind === 'fuzzy')).toBe(true);
    expect(res.results[0].reason).toBe('Close spelling: "Yashodep" → "Yashodeep"');
    expect(searchCompanies(index, 'yashodep agro').results[0].reason).toBe(
      'Close spelling: "yashodep" → "Yashodeep"',
    );
  });

  it('case 12: Kaveriya Trding fuzzy-matches all 6 Kaveriya Trading companies', () => {
    const res = searchCompanies(index, 'Kaveriya Trding');
    expect(res.results).toHaveLength(6);
    expect(res.results.every((r) => r.company.name.includes('Kaveriya Trading'))).toBe(true);
    expect(res.results.every((r) => r.kind === 'fuzzy')).toBe(true);
  });

  it('case 13: Sahydriya Healthcare fuzzy-matches all 3 Sahyadriya Healthcare companies', () => {
    const res = searchCompanies(index, 'Sahydriya Healthcare');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U17981RJ2009PTC100822',
        'U29020RJ1998PTC111234',
        'U77904TG2017PTC148772',
      ]),
    );
  });

  it('case 14: Nilgirica Foods Private Limited returns 2 current then 1 former-name', () => {
    const res = searchCompanies(index, 'Nilgirica Foods Private Limited');
    expect(cins(res)).toEqual([
      'U84331KA1987PTC148498',
      'U85618WB2013PLC102466',
      'U89543RJ2020PTC122468',
    ]);
    expect(res.results[2].matchedField).toBe('oldName');
  });

  it('case 15: filter mismatch reports hidden count', () => {
    const res = searchCompanies(index, 'Lotusfield Healthcare', { state: 'Karnataka' });
    expect(res.results).toHaveLength(0);
    expect(res.totalMatchingQuery).toBe(3);
    expect(res.hiddenByFilters).toBe(3);
  });

  it('case 16: unknown name returns 0 rows with helpful suggestions', () => {
    const res = searchCompanies(index, 'Zylophone Motors');
    expect(res.results).toHaveLength(0);
    expect(res.suggestions.length).toBeGreaterThan(0);
  });

  it('case 17: empty, whitespace, punctuation-only, and very long queries', () => {
    const empty = searchCompanies(index, '');
    expect(empty.mode).toBe('browse');
    expect(empty.results).toHaveLength(600);

    const ws = searchCompanies(index, '   ');
    expect(ws.mode).toBe('browse');
    expect(ws.results).toHaveLength(600);

    const punct = searchCompanies(index, '!!!');
    expect(punct.mode).toBe('empty-punctuation');
    expect(punct.results).toHaveLength(0);

    const long = searchCompanies(index, 'a'.repeat(500));
    expect(long.truncated).toBe(true);
    expect(long.effectiveQuery.length).toBeLessThanOrEqual(MAX_QUERY_LENGTH);
  });

  it('case 18: Aarohan Argo allows 1 adjacent swap on short word without false positives', () => {
    const res = searchCompanies(index, 'Aarohan Argo');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U62177TG1996PTC124660',
        'U84883GJ2013PLC125071',
        'U67246MH2007PTC135483',
      ]),
    );
    expect(res.results.every((r) => r.kind === 'fuzzy')).toBe(true);
    expect(res.results.some((r) => /manthan/i.test(r.company.name))).toBe(false);
  });

  it('case 19: misspelt legal suffixes do not block a match', () => {
    const res = searchCompanies(index, 'Yashodeep Agro Privte Limted');
    expect(res.results).toHaveLength(7);
    expect(res.results.every((r) => r.company.name.includes('Yashodeep Agro'))).toBe(true);
  });

  it('case 20: extra space in "Blue Peak Software" matches all 4 Bluepeak Software rows', () => {
    const res = searchCompanies(index, 'Blue Peak Software');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U33447KL1989PTC101507',
        'U50097TN2012PTC108357',
        'U26831RJ2022PTC126441',
        'U67635DL2004PTC157677',
      ]),
    );
  });

  it('case 21: missing space in "Bluepeakinfra" matches all 3 Bluepeak Infra rows', () => {
    const res = searchCompanies(index, 'Bluepeakinfra');
    expect(new Set(cins(res))).toEqual(
      new Set([
        'U26441RJ1988PLC100137',
        'U20298TN2003PTC150690',
        'U86225WB2009PTC173706',
      ]),
    );
  });

  it('case 22: suffix-only and "India"-only queries return 0 matches in generic-only mode', () => {
    for (const q of ['Private Limited', 'Pvt Ltd', 'India', 'Privte Limted']) {
      const res = searchCompanies(index, q);
      expect(res.mode).toBe('generic-only');
      expect(res.results).toHaveLength(0);
    }
  });

  it('case 23: near-miss CIN returns only smallest distance and caps at MAX_NEAR_CIN_RESULTS', () => {
    const makeCo = (cin: string): Company => ({
      companyNumber: cin,
      name: `Test Co ${cin} Private Limited`,
      oldName: '',
      state: 'Maharashtra',
      incorporated: '2020-01-01',
      status: 'Active',
      paidUpCapitalInr: 1000000,
    });

    // 1 hit at d=1 and 6 hits at d=2 -> return ONLY the d=1 hit
    const fixtureMinDist = createSearchIndex([
      makeCo('U10000MH2020PTC100001'), // d=1 vs ...000
      makeCo('U10000MH2020PTC100011'), // d=2
      makeCo('U10000MH2020PTC100012'), // d=2
      makeCo('U10000MH2020PTC100013'), // d=2
      makeCo('U10000MH2020PTC100014'), // d=2
      makeCo('U10000MH2020PTC100015'), // d=2
      makeCo('U10000MH2020PTC100016'), // d=2
    ]);
    const resMin = searchCompanies(fixtureMinDist, 'U10000MH2020PTC100000');
    expect(resMin.mode).toBe('cin-near');
    expect(cins(resMin)).toEqual(['U10000MH2020PTC100001']);
    expect(resMin.totalNearMatches).toBe(1);
    expect(resMin.nearMatchesTruncated).toBe(false);

    // 8 tied hits at d=1 -> capped at MAX_NEAR_CIN_RESULTS (5), sorted deterministically
    const fixtureCap = createSearchIndex(
      ['8', '7', '6', '5', '4', '3', '2', '1'].map((d) =>
        makeCo(`U10000MH2020PTC10000${d}`),
      ),
    );
    const resCap = searchCompanies(fixtureCap, 'U10000MH2020PTC100000');
    expect(resCap.mode).toBe('cin-near');
    expect(resCap.results).toHaveLength(MAX_NEAR_CIN_RESULTS);
    expect(cins(resCap)).toEqual([
      'U10000MH2020PTC100001',
      'U10000MH2020PTC100002',
      'U10000MH2020PTC100003',
      'U10000MH2020PTC100004',
      'U10000MH2020PTC100005',
    ]);
    expect(resCap.totalNearMatches).toBe(8);
    expect(resCap.nearMatchesTruncated).toBe(true);
  });
  it('case 24: Harbourly Electricals India Limited ranks matching Limited suffix ahead of Private Limited', () => {
    const res = searchCompanies(index, 'Harbourly Electricals India Limited');
    expect(res.results).toHaveLength(7);
    expect(cins(res).slice(0, 4)).toEqual([
      'U53661WB1995PLC121783', // Harbourly Electricals India Limited (exact)
      'U51316GJ2005PLC151786', // Harbourly Electricals Limited (core, suffix matches)
      'U35672MH2006PTC114659', // Harbourly Electricals India Private Limited (core, other suffix)
      'U78609RJ2019PTC145210', // Harbourly Electricals Private Limited (core, other suffix)
    ]);
    expect(res.results.slice(4).every((r) => r.matchedField === 'oldName')).toBe(true);
  });

  it('case 25: specific reported queries (short edits, spacing+typo, filler words)', () => {
    expect(searchCompanies(index, 'Girnar Infa').results.some((r) => r.company.name.startsWith('Girnar Infra'))).toBe(true);
    expect(searchCompanies(index, 'Quillon Ago').results.some((r) => r.company.name.startsWith('Quillon Agro'))).toBe(true);
    expect(searchCompanies(index, 'Yashodeep Aggro').results.some((r) => r.company.name.startsWith('Yashodeep Agro'))).toBe(true);
    expect(searchCompanies(index, 'Nilgirica Fods').results.some((r) => r.company.name.startsWith('Nilgirica Foods'))).toBe(true);

    expect(new Set(cins(searchCompanies(index, 'Blue Peak Sofware')))).toEqual(
      new Set([
        'U33447KL1989PTC101507',
        'U50097TN2012PTC108357',
        'U26831RJ2022PTC126441',
        'U67635DL2004PTC157677',
      ]),
    );
    expect(new Set(cins(searchCompanies(index, 'Bluepeaksoftwre')))).toEqual(
      new Set([
        'U33447KL1989PTC101507',
        'U50097TN2012PTC108357',
        'U26831RJ2022PTC126441',
        'U67635DL2004PTC157677',
      ]),
    );

    const kaveriyaCo = searchCompanies(index, 'Kaveriya Trading Co');
    expect(kaveriyaCo.results).toHaveLength(6);
    expect(kaveriyaCo.results.every((r) => r.company.name.includes('Kaveriya Trading'))).toBe(true);

    const kaveriyaMs = searchCompanies(index, 'M/s Kaveriya and Trading Co.');
    expect(kaveriyaMs.results).toHaveLength(6);
    expect(kaveriyaMs.results.every((r) => r.company.name.includes('Kaveriya Trading'))).toBe(true);

    for (const filler of ['Co', 'M/s', 'and', 'M/s Co Pvt Ltd']) {
      const res = searchCompanies(index, filler);
      expect(res.mode).toBe('generic-only');
      expect(res.results).toHaveLength(0);
    }

    // Aarohan must never pull in Manthan even with edits (and vice versa)
    for (const q of ['Aarohan Agro', 'Aarohan Ago', 'Aarohan Aggro', 'Aarohaan Agro']) {
      const res = searchCompanies(index, q);
      expect(res.results.some((r) => /manthan/i.test(r.company.name))).toBe(false);
    }
    expect(
      searchCompanies(index, 'manohan foods').results.some((r) =>
        /aarohan/i.test(r.company.name),
      ),
    ).toBe(false);
  });
});

describe('seeded single-typo recall across all 600 companies', () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a += 0x6d2b79f5;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mutateWord(
    word: string,
    kind: 'delete' | 'insert' | 'double' | 'replace' | 'swap',
    rand: () => number,
  ): string | null {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    if (kind === 'delete') {
      const pos = Math.floor(rand() * word.length);
      return word.slice(0, pos) + word.slice(pos + 1);
    }
    if (kind === 'insert') {
      const pos = Math.floor(rand() * (word.length + 1));
      const ch = letters[Math.floor(rand() * letters.length)];
      return word.slice(0, pos) + ch + word.slice(pos);
    }
    if (kind === 'double') {
      const pos = Math.floor(rand() * word.length);
      return word.slice(0, pos) + word[pos] + word.slice(pos);
    }
    if (kind === 'replace') {
      const pos = Math.floor(rand() * word.length);
      let ch = letters[Math.floor(rand() * letters.length)];
      if (ch === word[pos]) ch = letters[(letters.indexOf(ch) + 1) % letters.length];
      return word.slice(0, pos) + ch + word.slice(pos + 1);
    }
    // swap
    const candidates: number[] = [];
    for (let i = 0; i < word.length - 1; i++) {
      if (word[i] !== word[i + 1]) candidates.push(i);
    }
    if (candidates.length === 0) return null;
    const pos = candidates[Math.floor(rand() * candidates.length)];
    return word.slice(0, pos) + word[pos + 1] + word[pos] + word.slice(pos + 2);
  }

  const kinds: Array<'delete' | 'insert' | 'double' | 'replace' | 'swap'> = [
    'delete',
    'insert',
    'double',
    'replace',
    'swap',
  ];

  for (const kind of kinds) {
    it(`recalls every company under single "${kind}" typos across all core words`, () => {
      const rand = mulberry32(20261229 + kind.charCodeAt(0));
      let total = 0;
      let missed = 0;
      const sampleMisses: string[] = [];

      for (const company of companies) {
        const coreWords = normalizeText(company.name).coreTokens;
        for (let i = 0; i < coreWords.length; i++) {
          const mutated = mutateWord(coreWords[i], kind, rand);
          if (mutated === null) continue;
          total++;
          const queryWords = [...coreWords];
          queryWords[i] = mutated;
          const query = queryWords.join(' ');
          const res = searchCompanies(index, query);
          if (!res.results.some((r) => r.company.companyNumber === company.companyNumber)) {
            missed++;
            if (sampleMisses.length < 5) {
              sampleMisses.push(`${query} (expected ${company.name})`);
            }
          }
        }
      }

      expect(
        missed,
        `${kind}: missed ${missed}/${total}. Examples: ${sampleMisses.join('; ')}`,
      ).toBe(0);
    });
  }
});

describe('formatPaidUpCapitalInr', () => {
  it('formats crores and lakhs cleanly', () => {
    expect(formatPaidUpCapitalInr(42900000)).toBe('₹4.29 Cr');
    expect(formatPaidUpCapitalInr(600000)).toBe('₹6.00 L');
    expect(formatPaidUpCapitalInr(200000)).toBe('₹2.00 L');
  });
});
