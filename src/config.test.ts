import { describe, expect, it } from 'vitest';
import { resolveDataUrl } from './config';

describe('resolveDataUrl', () => {
  it('joins a trailing-slash base URL with the data path', () => {
    expect(resolveDataUrl('/filesure-company-search/', 'companies.csv')).toBe(
      '/filesure-company-search/data/companies.csv',
    );
  });

  it('adds a missing trailing slash before the data path', () => {
    expect(resolveDataUrl('/filesure-company-search', 'companies.csv')).toBe(
      '/filesure-company-search/data/companies.csv',
    );
  });
});
