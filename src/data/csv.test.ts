import { describe, expect, it } from 'vitest';
import companiesCsv from '../../public/data/companies.csv?raw';
import { extractFilterOptions, parseCompaniesCsv } from './csv';

describe('parseCompaniesCsv', () => {
  it('parses RFC-4180 CSV with BOM, CRLF, quoted commas, and escaped quotes', () => {
    const csv =
      '\uFEFFcompany_number,name,old_name,state,incorporated,status,paid_up_capital_inr\r\n' +
      'U12345MH2020PTC100001,"Acme, ""India"" Pvt Ltd",Old Co,Maharashtra,2020-01-15,Active,1500000\r\n';

    const rows = parseCompaniesCsv(csv);
    expect(rows).toEqual([
      {
        companyNumber: 'U12345MH2020PTC100001',
        name: 'Acme, "India" Pvt Ltd',
        oldName: 'Old Co',
        state: 'Maharashtra',
        incorporated: '2020-01-15',
        status: 'Active',
        paidUpCapitalInr: 1500000,
      },
    ]);
  });

  it('rejects malformed headers and invalid column counts', () => {
    expect(() => parseCompaniesCsv('a,b,c\n1,2,3\n')).toThrow(/header/i);
    expect(() =>
      parseCompaniesCsv(
        'company_number,name,old_name,state,incorporated,status,paid_up_capital_inr\n' +
          'ONLY,THREE,COLUMNS\n',
      ),
    ).toThrow(/column/i);
  });

  it('parses the full 600-row public/data/companies.csv cleanly', () => {
    const rows = parseCompaniesCsv(companiesCsv);
    expect(rows).toHaveLength(600);
    expect(rows.filter((r) => r.oldName !== '')).toHaveLength(90);

    const first = rows[0];
    expect(first).toEqual({
      companyNumber: 'U63241UP2023PTC100000',
      name: 'Chandika Textiles Private Limited',
      oldName: '',
      state: 'Uttar Pradesh',
      incorporated: '2023-07-22',
      status: 'Strike Off',
      paidUpCapitalInr: 14200000,
    });

    const filters = extractFilterOptions(rows);
    expect(filters.states).toHaveLength(10);
    expect(filters.statuses).toEqual([
      'Active',
      'Amalgamated',
      'Strike Off',
      'Under Liquidation',
    ]);
  });
});
