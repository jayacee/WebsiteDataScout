/**
 * DOM extraction primitives: selector generation, repeating-item detection, field
 * suggestion and record extraction. Reads text and attributes only — never runs page code.
 */

import type { DomFieldConfig } from '../types/scrape-job';
import type { TableSummary } from '../types/messages';
import { cleanText } from '../parsers/html-parser';

const URL_ATTRS = new Set(['href', 'src', 'srcset', 'action', 'data-src', 'poster']);
const ALLOWED_ATTRS = /^(href|src|srcset|alt|title|datetime|content|value|data-[\w-]+|aria-label|poster|id|class|name|rel|type)$/i;
export function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
  return value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}

/** Generated or state classes (CSS-in-JS hashes, `is-active`, …) make poor selectors. */
export function isUnstableClass(c: string): boolean {
  if (c.length >= 40 || /^(css|sc|jsx|svelte|emotion)-/.test(c) || c.startsWith('_')) return true;
  if (/(^|[-_])(active|hover|focus|selected|open|visible|hidden|show|current|disabled)$/i.test(c) || /^(is|has)-/.test(c)) return true;
  if (/\d{3,}/.test(c) || /__[a-zA-Z0-9]{5,}$/.test(c)) return true;
  // Hash-like tokens such as "a1b2c3", while keeping names like "col2" or "h3".
  return /^[a-zA-Z0-9]{5,}$/.test(c) && /\d/.test(c) && /[a-zA-Z]/.test(c) && !/^[a-z]+\d{1,2}$/i.test(c);
}

export function stableClasses(el: Element): string[] {
  return Array.from(el.classList)
    .filter((c) => !isUnstableClass(c))
    .slice(0, 3);
}

function segment(el: Element, withClasses = true): string {
  const tag = el.tagName.toLowerCase();
  const classes = withClasses ? stableClasses(el).slice(0, 2) : [];
  return tag + classes.map((c) => `.${cssEscape(c)}`).join('');
}

function nthOfType(el: Element): string {
  const parent = el.parentElement;
  if (!parent) return '';
  const same = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
  return same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : '';
}

function isStableId(id: string): boolean {
  return /^[A-Za-z][\w-]{1,40}$/.test(id) && !/\d{3,}/.test(id);
}

/** Generates a selector that uniquely identifies `el` in its document. */
export function uniqueSelector(el: Element): string {
  const doc = el.ownerDocument;
  if (el.id && isStableId(el.id) && doc.querySelectorAll(`#${cssEscape(el.id)}`).length === 1) return `#${cssEscape(el.id)}`;
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current !== doc.documentElement) {
    if (current.id && isStableId(current.id) && current !== el) {
      parts.unshift(`#${cssEscape(current.id)}`);
      break;
    }
    if (current === doc.body) {
      parts.unshift('body');
      break;
    }
    let part = segment(current);
    const parent: Element | null = current.parentElement;
    if (parent && Array.from(parent.children).filter((c) => c.matches(part)).length > 1) part += nthOfType(current);
    parts.unshift(part);
    const selector = parts.join(' > ');
    try {
      if (doc.querySelectorAll(selector).length === 1) return selector;
    } catch {
      // keep walking
    }
    current = parent;
  }
  return parts.join(' > ');
}

/** Selector for `el` relative to `item`, anchored with :scope. Empty string means the item itself. */
export function relativeSelector(item: Element, el: Element): string {
  if (item === el) return '';
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current !== item) {
    let part = segment(current);
    const parent: Element | null = current.parentElement;
    if (parent && Array.from(parent.children).filter((c) => c.matches(part)).length > 1) part += nthOfType(current);
    parts.unshift(part);
    current = parent;
  }
  return `:scope > ${parts.join(' > ')}`;
}

/** Splits `selector@attr` into its parts. */
export function splitFieldSelector(selector: string): { css: string; attr?: string } {
  const match = selector.match(/^(.*?)@([\w-]+)$/);
  if (match) return { css: match[1].trim(), attr: match[2] };
  return { css: selector.trim() };
}

export function readField(item: Element, selector: string): string {
  const { css, attr } = splitFieldSelector(selector);
  let el: Element | null = item;
  if (css) {
    try {
      el = item.querySelector(css);
    } catch {
      return '';
    }
  }
  if (!el) return '';
  if (attr) {
    if (!ALLOWED_ATTRS.test(attr)) return '';
    const value = el.getAttribute(attr) ?? '';
    if (URL_ATTRS.has(attr.toLowerCase()) && value && attr !== 'srcset') {
      try {
        return new URL(value, el.ownerDocument.baseURI).href;
      } catch {
        return value;
      }
    }
    return cleanText(value);
  }
  if (el.tagName === 'IMG') return cleanText(el.getAttribute('alt'));
  if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return cleanText((el as HTMLInputElement).value);
  return cleanText(el.textContent);
}

export function extractRecords(root: ParentNode, itemSelector: string, fields: DomFieldConfig[]): Record<string, string>[] {
  let items: Element[];
  try {
    items = Array.from(root.querySelectorAll(itemSelector));
  } catch {
    throw new Error(`Invalid selector: ${itemSelector}`);
  }
  return items.map((item) => {
    const record: Record<string, string> = {};
    for (const field of fields) record[field.name] = readField(item, field.selector);
    return record;
  });
}

function signature(el: Element): string {
  return el.tagName + '|' + stableClasses(el).sort().join('.');
}

/** Finds the nearest ancestor of `el` (or `el` itself) that repeats among its siblings. */
export function findRepeatingItem(el: Element, minRepeats = 3): { item: Element; selector: string; count: number } | null {
  const doc = el.ownerDocument;
  let current: Element | null = el;
  let best: { item: Element; selector: string; count: number } | null = null;
  while (current && current !== doc.body && current !== doc.documentElement) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    const sig = signature(current);
    const similar = Array.from(parent.children).filter((c) => signature(c) === sig);
    if (similar.length >= minRepeats || (current.tagName === 'TR' && similar.length >= 2) || (current.tagName === 'LI' && similar.length >= 2)) {
      const classes = stableClasses(current);
      const common = classes.filter((c) => similar.every((s) => s.classList.contains(c)));
      const itemPart = current.tagName.toLowerCase() + common.map((c) => `.${cssEscape(c)}`).join('');
      const selector = current.tagName === 'TR' ? `${uniqueSelector(parent)} > tr:has(> td)` : `${uniqueSelector(parent)} > ${itemPart}`;
      let count = 0;
      try {
        count = doc.querySelectorAll(selector).length;
      } catch {
        count = similar.length;
      }
      best = { item: current, selector, count };
      break;
    }
    current = parent;
  }
  return best;
}

function fieldName(el: Element, used: Set<string>, fallback: string): string {
  const fromClass = stableClasses(el)
    .map((c) => c.replace(/^(product|item|card|result|listing)[-_]+/i, '').replace(/[-_]+/g, ' ').trim())
    .find((c) => c.length > 1 && c.length < 30);
  const base = (fromClass || el.getAttribute('itemprop') || fallback).toLowerCase().replace(/\s+/g, '_');
  let name = base;
  let n = 2;
  while (used.has(name)) name = `${base}_${n++}`;
  used.add(name);
  return name;
}

/** Suggests fields within an item: text-bearing elements, links and images. */
export function suggestFields(item: Element, max = 15): DomFieldConfig[] {
  const fields: DomFieldConfig[] = [];
  const used = new Set<string>();
  const seenSelectors = new Set<string>();
  const add = (el: Element, suffix: string, fallback: string) => {
    const selector = relativeSelector(item, el) + suffix;
    if (seenSelectors.has(selector) || fields.length >= max) return;
    seenSelectors.add(selector);
    fields.push({ name: fieldName(el, used, fallback), selector });
  };

  if (item.tagName === 'TR') {
    Array.from(item.children).forEach((cell, i) => {
      if (fields.length < max) fields.push({ name: fieldName(cell, used, `column${i + 1}`), selector: `:scope > ${cell.tagName.toLowerCase()}:nth-child(${i + 1})` });
    });
    return fields;
  }

  const walker = item.ownerDocument.createTreeWalker(item, 1 /* SHOW_ELEMENT */);
  let node: Node | null = walker.currentNode;
  while (node && fields.length < max) {
    const el = node as Element;
    const tag = el.tagName;
    if (!['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE'].includes(tag)) {
      const ownText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (tag === 'A' && el.getAttribute('href')) {
        if (cleanText(el.textContent)) add(el, '', 'link_text');
        add(el, '@href', 'url');
      } else if (tag === 'IMG') {
        add(el, '@src', 'image');
        if (el.getAttribute('alt')) add(el, '@alt', 'image_alt');
      } else if (el.hasAttribute('datetime')) {
        add(el, '@datetime', 'date');
      } else if (ownText && el !== item) {
        add(el, '', tag.toLowerCase() === 'span' || tag.toLowerCase() === 'div' ? 'text' : tag.toLowerCase());
      }
    }
    node = walker.nextNode();
  }
  if (fields.length === 0) fields.push({ name: 'text', selector: '' });
  return fields;
}

const CLICKABLE = 'a[href], button, [role="button"], [role="link"], input[type="submit"], input[type="button"], [onclick]';

/** The clickable control a click landed in (e.g. the `<a>` around an icon or `<span>`). */
export function clickableTarget(el: Element): Element {
  return el.closest(CLICKABLE) ?? el;
}

function attrSelector(el: Element, name: string, op: '=' | '~=' = '='): string | null {
  const value = el.getAttribute(name);
  if (!value || value.length > 80) return null;
  return `${el.tagName.toLowerCase()}[${name}${op}"${value.replace(/"/g, '\\"')}"]`;
}

/**
 * Builds a selector for a pagination control such as a "Next" button. Stable, meaningful
 * attributes are preferred over positions, because the control usually moves between pages
 * (e.g. a "Previous" link appears on page 2). The selector must find this element first,
 * since clicking uses the first match.
 */
export function controlSelector(target: Element): string {
  const el = clickableTarget(target);
  const doc = el.ownerDocument;
  const tag = el.tagName.toLowerCase();
  const firstMatchIsEl = (selector: string) => {
    try {
      return doc.querySelector(selector) === el;
    } catch {
      return false;
    }
  };

  const candidates: Array<string | null> = [];
  if (el.id && isStableId(el.id)) candidates.push(`#${cssEscape(el.id)}`);
  if (/\bnext\b/i.test(el.getAttribute('rel') ?? '')) candidates.push(`${tag}[rel~="next"]`);
  for (const name of ['aria-label', 'data-testid', 'data-test', 'data-qa', 'data-cy', 'title']) candidates.push(attrSelector(el, name));
  const classes = stableClasses(el);
  const nextClass = classes.find((c) => /next/i.test(c));
  if (nextClass) candidates.push(`${tag}.${cssEscape(nextClass)}`);
  // Scope by the nearest pagination container, e.g. `.pagination a.next`.
  const container = el.parentElement?.closest('nav, [class*="pagination" i], [class*="pager" i], [aria-label*="pagination" i]');
  if (container && container !== el) {
    const scope = container.id && isStableId(container.id) ? `#${cssEscape(container.id)}` : segment(container);
    if (nextClass) candidates.push(`${scope} ${tag}.${cssEscape(nextClass)}`);
    if (classes.length) candidates.push(`${scope} ${tag}${classes.slice(0, 2).map((c) => `.${cssEscape(c)}`).join('')}`);
    candidates.push(`${scope} > ${tag}:last-child`);
  }
  for (const c of candidates) if (c && firstMatchIsEl(c)) return c;
  return uniqueSelector(el);
}

export function countMatches(doc: Document, selector: string): number {
  try {
    return doc.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

/** Summarises the data tables on a page, with ready-made item selectors and fields. */
export function summariseTables(doc: Document): TableSummary[] {
  return Array.from(doc.querySelectorAll('table'))
    .map((table) => {
      const rows = Array.from(table.querySelectorAll('tr')).filter((r) => r.querySelector('td'));
      if (rows.length === 0) return null;
      const headerRow = table.querySelector('thead tr') ?? Array.from(table.querySelectorAll('tr')).find((r) => r.querySelector('th') && !r.querySelector('td'));
      const width = Math.max(...rows.slice(0, 20).map((r) => r.children.length));
      const headers = Array.from({ length: width }, (_, i) => cleanText(headerRow?.children[i]?.textContent) || `column${i + 1}`);
      const used = new Set<string>();
      const fields = headers.map((h, i) => {
        let name = h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `column${i + 1}`;
        let n = 2;
        const base = name;
        while (used.has(name)) name = `${base}_${n++}`;
        used.add(name);
        return { name, selector: `:scope > :nth-child(${i + 1})` };
      });
      const tableSelector = uniqueSelector(table);
      return {
        selector: tableSelector,
        caption: cleanText(table.querySelector('caption')?.textContent) || headers.slice(0, 3).join(', '),
        headers,
        rowCount: rows.length,
        itemSelector: `${tableSelector} tr:has(> td)`,
        fields,
      };
    })
    .filter((t): t is TableSummary => t !== null);
}
