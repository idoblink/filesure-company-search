import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const csvPath = resolve(process.argv[2] ?? 'public/data/companies.csv');
const rawBuf = readFileSync(csvPath);
const hasBom =
  rawBuf.length >= 3 && rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf;
const raw = rawBuf.toString('utf8');

const crlfCount = (raw.match(/\r\n/g) ?? []).length;
const lfOnlyCount = (raw.replace(/\r\n/g, '').match(/\n/g) ?? []).length;
const endsWithNewline = raw.endsWith('\n');
const nonAsciiChars = [...new Set([...raw].filter((c) => c.charCodeAt(0) > 127))];

// Minimal RFC-4180 CSV parser for profiling
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let quotedFieldCount = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
      quotedFieldCount++;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, quotedFieldCount, unclosedQuote: inQuotes };
}

const { rows, quotedFieldCount, unclosedQuote } = parseCsv(hasBom ? raw.slice(1) : raw);
const header = rows[0];
const dataRows = rows.slice(1);
const badColCounts = dataRows
  .map((r, i) => ({ line: i + 2, len: r.length, row: r }))
  .filter((x) => x.len !== header.length);

const records = dataRows.map((r, i) => {
  const obj = { _line: i + 2 };
  header.forEach((col, idx) => {
    obj[col] = r[idx] ?? '';
  });
  return obj;
});

function countMap(values) {
  const m = new Map();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}

function findDups(items, keyFn) {
  const m = new Map();
  for (const item of items) {
    const k = keyFn(item);
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(item);
  }
  return [...m.entries()].filter(([, arr]) => arr.length > 1);
}

function stripLegal(name) {
  return name
    .toLowerCase()
    .replace(/[.,&()\-/]+/g, ' ')
    .replace(/\b(private|pvt|limited|ltd|llp|opc|india|indian|and)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normBasic(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 4) return 5;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

console.log('=== FILE STRUCTURE ===');
console.log({
  csvPath,
  bytes: rawBuf.length,
  hasBom,
  crlfCount,
  lfOnlyCount,
  endsWithNewline,
  nonAsciiChars,
  quotedFieldCount,
  unclosedQuote,
  header,
  dataRowCount: records.length,
  badColCounts,
});

console.log('\n=== BLANKS & WHITESPACE ===');
for (const col of header) {
  const empty = records.filter((r) => r[col] === '').length;
  const wsOnly = records.filter((r) => r[col] !== '' && r[col].trim() === '').length;
  const padded = records.filter((r) => r[col] !== r[col].trim()).length;
  const doubleSpace = records.filter((r) => /  /.test(r[col])).length;
  console.log({ col, empty, wsOnly, padded, doubleSpace });
}

console.log('\n=== EXACT & NORMALIZED DUPLICATES ===');
const dupCin = findDups(records, (r) => r.company_number);
const dupCinCi = findDups(records, (r) => r.company_number.trim().toLowerCase());
const dupNameExact = findDups(records, (r) => r.name);
const dupNameNorm = findDups(records, (r) => normBasic(r.name));
const dupNameCore = findDups(records, (r) => stripLegal(r.name));
const dupOldExact = findDups(records, (r) => r.old_name);
const dupOldCore = findDups(records, (r) => stripLegal(r.old_name));

console.log('dup company_number exact:', dupCin.length, dupCin.map(([k, v]) => [k, v.length]));
console.log('dup company_number case-insensitive:', dupCinCi.length);
console.log('dup name exact:', dupNameExact.length, dupNameExact.slice(0, 15).map(([k, v]) => [k, v.map((r) => r.company_number)]));
console.log('dup name normalized:', dupNameNorm.length, dupNameNorm.slice(0, 15).map(([k, v]) => [k, v.map((r) => r.name)]));
console.log('dup name core (no legal/India):', dupNameCore.length);
const coreDiffExamples = dupNameCore
  .map(([k, v]) => ({ core: k, count: v.length, names: [...new Set(v.map((r) => r.name))] }))
  .filter((x) => x.names.length > 1);
console.log('core-colliding distinct names count:', coreDiffExamples.length);
console.log('sample core-colliding distinct names:', coreDiffExamples.slice(0, 15));
console.log('dup old_name exact:', dupOldExact.length, dupOldExact.slice(0, 10).map(([k, v]) => [k, v.length]));
console.log('dup old_name core:', dupOldCore.length, dupOldCore.slice(0, 10).map(([k, v]) => [k, v.map((r) => r.old_name)]));

console.log('\n=== NAME CROSS-CHECKS (OLD_NAME VS NAME) ===');
const oldPresent = records.filter((r) => r.old_name.trim() !== '');
console.log('old_name present:', oldPresent.length, 'blank:', records.length - oldPresent.length);
const nameSetExact = new Set(records.map((r) => r.name));
const nameSetCore = new Map();
for (const r of records) {
  const k = stripLegal(r.name);
  if (!nameSetCore.has(k)) nameSetCore.set(k, []);
  nameSetCore.get(k).push(r);
}
const oldMatchesOtherExact = oldPresent.filter((r) => nameSetExact.has(r.old_name));
const oldMatchesOtherCore = oldPresent.filter((r) => nameSetCore.has(stripLegal(r.old_name)));
console.log('old_name matches some name exactly:', oldMatchesOtherExact.length);
console.log('old_name matches some name by core:', oldMatchesOtherCore.length, oldMatchesOtherCore.slice(0, 10).map((r) => ({ cin: r.company_number, name: r.name, old_name: r.old_name })));
console.log('old_name == own name:', oldPresent.filter((r) => r.old_name.toLowerCase() === r.name.toLowerCase()).length);
console.log('old_name shares first word with name:', oldPresent.filter((r) => r.old_name.split(' ')[0].toLowerCase() === r.name.split(' ')[0].toLowerCase()).length);
console.log('sample old_names:', oldPresent.slice(0, 15).map((r) => ({ cin: r.company_number, name: r.name, old_name: r.old_name })));

console.log('\n=== LEGAL SUFFIXES & SPECIAL CHARS ===');
function suffixOf(name) {
  const m = name.match(/(Private Limited|Pvt\.? Ltd\.?|Limited|Ltd\.?|LLP|OPC.*)$/i);
  return m ? m[0] : '(other)';
}
console.log('name suffixes:', Object.fromEntries(countMap(records.map((r) => suffixOf(r.name)))));
console.log('old_name suffixes:', Object.fromEntries(countMap(oldPresent.map((r) => suffixOf(r.old_name)))));
console.log('name punctuation chars:', [...new Set(records.flatMap((r) => [...r.name].filter((c) => !/[a-zA-Z0-9 ]/.test(c))))]);
console.log('old_name punctuation chars:', [...new Set(oldPresent.flatMap((r) => [...r.old_name].filter((c) => !/[a-zA-Z0-9 ]/.test(c))))]);
console.log('names with digits:', records.filter((r) => /\d/.test(r.name)).map((r) => r.name));
console.log('old_names with digits:', oldPresent.filter((r) => /\d/.test(r.old_name)).map((r) => r.old_name));

const nameLens = records.map((r) => r.name.length).sort((a, b) => a - b);
const oldLens = oldPresent.map((r) => r.old_name.length).sort((a, b) => a - b);
console.log('name len min/median/max:', nameLens[0], nameLens[Math.floor(nameLens.length / 2)], nameLens[nameLens.length - 1]);
console.log('old_name len min/median/max:', oldLens[0], oldLens[Math.floor(oldLens.length / 2)], oldLens[oldLens.length - 1]);
console.log('longest names:', [...records].sort((a, b) => b.name.length - a.name.length).slice(0, 5).map((r) => r.name));
console.log('shortest names:', [...records].sort((a, b) => a.name.length - b.name.length).slice(0, 5).map((r) => r.name));

console.log('\n=== FIRST-WORD & SECOND-WORD VOCABULARY ===');
const firstWords = countMap(records.map((r) => r.name.split(' ')[0]));
const secondWords = countMap(records.map((r) => r.name.split(' ')[1] ?? ''));
console.log('unique first words:', firstWords.size);
console.log('top 20 first words:', [...firstWords.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20));
console.log('unique second words:', secondWords.size);
console.log('top 20 second words:', [...secondWords.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20));

console.log('\n=== NEAR-IDENTICAL FIRST WORDS (edit dist 1..2) ===');
const uniqFW = [...firstWords.keys()].sort();
const nearFW = [];
for (let i = 0; i < uniqFW.length; i++) {
  for (let j = i + 1; j < uniqFW.length; j++) {
    const d = levenshtein(uniqFW[i].toLowerCase(), uniqFW[j].toLowerCase());
    if (d > 0 && d <= 2) nearFW.push([uniqFW[i], uniqFW[j], d]);
  }
}
console.log('near-identical first words count:', nearFW.length);
console.log('all/sample near first words:', nearFW.slice(0, 40));

console.log('\n=== NEAR-IDENTICAL FULL CORE NAMES (distinct, edit dist 1..3) ===');
const uniqCores = [...new Set(records.map((r) => stripLegal(r.name)))].sort();
const nearCores = [];
for (let i = 0; i < uniqCores.length; i++) {
  for (let j = i + 1; j < uniqCores.length; j++) {
    const d = levenshtein(uniqCores[i], uniqCores[j]);
    if (d > 0 && d <= 3) nearCores.push([uniqCores[i], uniqCores[j], d]);
  }
}
console.log('near-identical core names count:', nearCores.length);
console.log('sample near core names (d<=2 first):', nearCores.filter((x) => x[2] <= 2).slice(0, 30));
console.log('sample near core names (d==3):', nearCores.filter((x) => x[2] === 3).slice(0, 20));

console.log('\n=== NEAR-IDENTICAL FULL NORMALIZED NAMES (distinct, edit dist 1..3) ===');
const uniqNorm = [...new Set(records.map((r) => normBasic(r.name)))].sort();
const nearNorm = [];
for (let i = 0; i < uniqNorm.length; i++) {
  for (let j = i + 1; j < uniqNorm.length; j++) {
    const d = levenshtein(uniqNorm[i], uniqNorm[j]);
    if (d > 0 && d <= 3) nearNorm.push([uniqNorm[i], uniqNorm[j], d]);
  }
}
console.log('near-identical full norm names count:', nearNorm.length);
console.log('sample near full norm names:', nearNorm.slice(0, 25));

console.log('\n=== COMPANY NUMBER (CIN) CHECKS ===');
const cinRe = /^([UL])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/;
const stateCodes = {
  Maharashtra: 'MH',
  Karnataka: 'KA',
  'Tamil Nadu': 'TN',
  Telangana: 'TG',
  Delhi: 'DL',
  Gujarat: 'GJ',
  Rajasthan: 'RJ',
  'Uttar Pradesh': 'UP',
  'West Bengal': 'WB',
  Kerala: 'KL',
};
const badCin = [];
const cinStateMismatch = [];
const cinYearMismatch = [];
const prefixes = new Map();
const classes = new Map();
const cinStates = new Map();
const suffixNums = new Map();
const serialDiffs = new Map();

let prevSerial = null;
for (const r of records) {
  const m = r.company_number.match(cinRe);
  if (!m) {
    badCin.push({ line: r._line, cin: r.company_number, name: r.name });
    continue;
  }
  const [, prefix, , st, yr, cls, serial] = m;
  prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1);
  classes.set(cls, (classes.get(cls) ?? 0) + 1);
  cinStates.set(st, (cinStates.get(st) ?? 0) + 1);
  const expectedSt = stateCodes[r.state];
  if (expectedSt && expectedSt !== st) {
    cinStateMismatch.push({ cin: r.company_number, cinSt: st, state: r.state });
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.incorporated) && r.incorporated.slice(0, 4) !== yr) {
    cinYearMismatch.push({ cin: r.company_number, cinYr: yr, incorporated: r.incorporated });
  }
  const num = Number(serial);
  if (prevSerial !== null) {
    const diff = num - prevSerial;
    serialDiffs.set(diff, (serialDiffs.get(diff) ?? 0) + 1);
  }
  prevSerial = num;
}
console.log('bad CIN format count:', badCin.length, badCin.slice(0, 10));
console.log('CIN prefixes:', Object.fromEntries(prefixes));
console.log('CIN classes:', Object.fromEntries(classes));
console.log('CIN state codes:', Object.fromEntries(cinStates));
console.log('CIN state vs state column mismatches:', cinStateMismatch.length, cinStateMismatch.slice(0, 10));
console.log('CIN year vs incorporated mismatches:', cinYearMismatch.length, cinYearMismatch.slice(0, 10));
console.log('CIN serial step diffs:', Object.fromEntries(serialDiffs));

const classNameMismatches = records.filter((r) => {
  const m = r.company_number.match(cinRe);
  if (!m) return false;
  const cls = m[5];
  const isPvt = /Private/i.test(r.name);
  return (cls === 'PTC' && !isPvt) || (cls === 'PLC' && isPvt);
});
console.log('CIN class vs name (PTC/PLC) mismatches:', classNameMismatches.length, classNameMismatches.slice(0, 10));

console.log('\n=== STATES ===');
console.log(Object.fromEntries([...countMap(records.map((r) => r.state)).entries()].sort((a, b) => b[1] - a[1])));

console.log('\n=== STATUS ===');
console.log(Object.fromEntries([...countMap(records.map((r) => r.status)).entries()].sort((a, b) => b[1] - a[1])));

console.log('\n=== INCORPORATED DATES ===');
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const badDates = records.filter((r) => {
  if (!dateRe.test(r.incorporated)) return true;
  const [y, mo, d] = r.incorporated.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d;
});
const datesSorted = records.map((r) => r.incorporated).filter((d) => dateRe.test(d)).sort();
console.log('bad dates:', badDates.length, badDates.slice(0, 10));
console.log('min date:', datesSorted[0], 'max date:', datesSorted[datesSorted.length - 1]);
console.log('future dates (>2026-12-29):', datesSorted.filter((d) => d > '2026-12-29'));

console.log('\n=== PAID UP CAPITAL (INR) ===');
const nonIntCap = records.filter((r) => !/^\d+$/.test(r.paid_up_capital_inr));
const caps = records.map((r) => Number(r.paid_up_capital_inr)).filter(Number.isFinite).sort((a, b) => a - b);
console.log('non-integer/odd capital:', nonIntCap.length, nonIntCap.slice(0, 10).map((r) => ({ cin: r.company_number, cap: r.paid_up_capital_inr })));
console.log('zero or negative:', caps.filter((c) => c <= 0).length);
console.log('min:', caps[0], 'p10:', caps[Math.floor(caps.length * 0.1)], 'median:', caps[Math.floor(caps.length * 0.5)], 'p90:', caps[Math.floor(caps.length * 0.9)], 'max:', caps[caps.length - 1]);
console.log('smallest 5:', caps.slice(0, 5));
console.log('largest 5:', caps.slice(-5));
console.log('multiples of 100000:', caps.filter((c) => c % 100000 === 0).length, 'of', caps.length);
console.log('all unique status-name pairs / same name different states:');
for (const [core, arr] of dupNameCore.slice(0, 8)) {
  console.log('  CLUSTER:', core, arr.map((r) => `${r.company_number} | ${r.name} | ${r.state} | ${r.status} | ${r.incorporated}`));
}
