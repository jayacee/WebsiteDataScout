/**
 * Safe HTML inspection. DOMParser documents are inert: scripts never run and
 * resources are not loaded, so untrusted HTML can be analysed here.
 */

import type { ParseResult } from './json-parser';

export interface HtmlTable {
  index: number;
  caption: string;
  headers: string[];
  rows: Record<string, string>[];
}

export function parseHtml(text: string): ParseResult<Document> {
  if (typeof DOMParser === 'undefined') return { ok: false, error: 'DOMParser is not available in this context' };
  return { ok: true, value: new DOMParser().parseFromString(text, 'text/html') };
}

export function cleanText(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** Extracts every data table (one with at least one row of cells) as records keyed by header. */
export function extractTables(root: ParentNode): HtmlTable[] {
  const tables = Array.from(root.querySelectorAll('table'));
  return tables
    .map((table, index) => {
      const headerCells = table.querySelectorAll('thead th, thead td');
      let headers = Array.from(headerCells).map((c) => cleanText(c.textContent));
      let bodyRows = Array.from(table.querySelectorAll('tbody tr, :scope > tr'));
      if (headers.length === 0) {
        const first = table.querySelector('tr');
        if (first && first.querySelectorAll('th').length > 0) {
          headers = Array.from(first.children).map((c) => cleanText(c.textContent));
          bodyRows = bodyRows.filter((r) => r !== first);
        }
      }
      const width = Math.max(headers.length, ...bodyRows.map((r) => r.children.length), 0);
      const names = Array.from({ length: width }, (_, i) => headers[i] || `column${i + 1}`);
      const rows = bodyRows
        .filter((r) => r.querySelectorAll('td').length > 0)
        .map((r) => {
          const record: Record<string, string> = {};
          Array.from(r.children).forEach((cell, i) => {
            record[names[i] ?? `column${i + 1}`] = cleanText(cell.textContent);
          });
          return record;
        });
      return { index, caption: cleanText(table.querySelector('caption')?.textContent), headers: names, rows };
    })
    .filter((t) => t.rows.length > 0);
}

/** Short summary of an HTML document for the explorer. */
export function describeHtml(doc: Document): string {
  const tables = doc.querySelectorAll('table').length;
  const lists = doc.querySelectorAll('ul, ol').length;
  const links = doc.querySelectorAll('a[href]').length;
  return `HTML document: ${tables} tables, ${lists} lists, ${links} links`;
}
