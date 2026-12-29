import type { Company, FilterOptions } from './types';

const EXPECTED_HEADER = [
  'company_number',
  'name',
  'old_name',
  'state',
  'incorporated',
  'status',
  'paid_up_capital_inr',
] as const;

/** Minimal RFC-4180 CSV parser handling BOM, CRLF/LF, quoted fields, and escaped quotes. */
function parseCsvRows(raw: string): string[][] {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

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
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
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

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field');
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export function parseCompaniesCsv(raw: string): Company[] {
  const rows = parseCsvRows(raw);
  if (rows.length === 0) {
    throw new Error('Malformed CSV: file is empty');
  }

  const header = rows[0].map((col) => col.trim());
  const headerValid =
    header.length === EXPECTED_HEADER.length &&
    EXPECTED_HEADER.every((col, idx) => header[idx] === col);

  if (!headerValid) {
    throw new Error(
      `Malformed CSV header: expected ${EXPECTED_HEADER.join(',')}, got ${header.join(',')}`,
    );
  }

  return rows.slice(1).map((cols, idx) => {
    const lineNumber = idx + 2;
    if (cols.length !== EXPECTED_HEADER.length) {
      throw new Error(
        `Malformed CSV row at line ${lineNumber}: expected ${EXPECTED_HEADER.length} columns, got ${cols.length}`,
      );
    }

    const [
      companyNumber,
      name,
      oldName,
      state,
      incorporated,
      status,
      paidUpCapitalRaw,
    ] = cols;

    const paidUpCapitalInr = Number(paidUpCapitalRaw);
    if (!Number.isFinite(paidUpCapitalInr) || paidUpCapitalInr < 0) {
      throw new Error(
        `Malformed CSV row at line ${lineNumber}: invalid paid_up_capital_inr "${paidUpCapitalRaw}"`,
      );
    }

    return {
      companyNumber,
      name,
      oldName,
      state,
      incorporated,
      status,
      paidUpCapitalInr,
    };
  });
}

export function extractFilterOptions(companies: readonly Company[]): FilterOptions {
  const states = new Set<string>();
  const statuses = new Set<string>();
  for (const company of companies) {
    if (company.state) states.add(company.state);
    if (company.status) statuses.add(company.status);
  }
  return {
    states: [...states].sort((a, b) => a.localeCompare(b)),
    statuses: [...statuses].sort((a, b) => a.localeCompare(b)),
  };
}
