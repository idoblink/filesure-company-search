export function resolveDataUrl(baseUrl: string, fileName: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalizedBase}data/${fileName}`;
}
