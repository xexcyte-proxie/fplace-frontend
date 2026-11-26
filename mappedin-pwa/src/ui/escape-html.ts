/**
 * Escape text interpolated into HTML templates: element content and double-quoted
 * attributes (templates never use single-quoted attributes). The single shared copy -
 * import this rather than adding a local one.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
