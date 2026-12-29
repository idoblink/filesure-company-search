export interface UrlSearchState {
  readonly query: string;
  readonly state: string;
  readonly status: string;
}

export function readUrlState(search: string): UrlSearchState {
  const params = new URLSearchParams(search);
  return {
    query: params.get('q') ?? '',
    state: params.get('state') ?? '',
    status: params.get('status') ?? '',
  };
}

export function buildUrlSearch(next: UrlSearchState): string {
  const params = new URLSearchParams();
  const trimmedQuery = next.query.trim();
  if (trimmedQuery) params.set('q', trimmedQuery);
  if (next.state) params.set('state', next.state);
  if (next.status) params.set('status', next.status);
  const str = params.toString();
  return str ? `?${str}` : '';
}
