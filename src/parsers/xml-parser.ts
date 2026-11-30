/**
 * Converts XML into a plain JavaScript structure using DOMParser.
 *
 * Rules: repeating child elements become arrays, attributes become `@name` keys,
 * leaf elements become their text, and mixed elements keep text under `#text`.
 * A wrapper element whose children are all the same repeated element collapses
 * into an array (`<products><product/><product/></products>` → `{ products: [...] }`).
 */

import type { ParseResult } from './json-parser';

const ENTITY_DECLARATION = /<!DOCTYPE[^>]*\[[\s\S]*?<!ENTITY/i;
const EXTERNAL_DOCTYPE = /<!DOCTYPE[^>[]*(SYSTEM|PUBLIC)/i;

function getParser(): DOMParser {
  if (typeof DOMParser === 'undefined') throw new Error('DOMParser is not available in this context');
  return new DOMParser();
}

export function elementToValue(element: Element): unknown {
  const result: Record<string, unknown> = {};
  for (const attr of Array.from(element.attributes)) {
    if (attr.name.startsWith('xmlns')) continue;
    result[`@${attr.name}`] = attr.value;
  }

  const children = Array.from(element.children);
  const text = Array.from(element.childNodes)
    .filter((n) => n.nodeType === 3 || n.nodeType === 4) // text and CDATA
    .map((n) => n.nodeValue ?? '')
    .join('')
    .trim();

  if (children.length === 0) {
    if (Object.keys(result).length === 0) return text;
    if (text) result['#text'] = text;
    return result;
  }

  const counts = new Map<string, number>();
  for (const child of children) counts.set(child.nodeName, (counts.get(child.nodeName) ?? 0) + 1);

  // Collapse homogeneous wrappers into arrays.
  if (counts.size === 1 && children.length > 1 && Object.keys(result).length === 0 && !text) {
    return children.map(elementToValue);
  }

  for (const child of children) {
    const name = child.nodeName;
    const value = elementToValue(child);
    if ((counts.get(name) ?? 0) > 1) {
      const list = (result[name] as unknown[] | undefined) ?? [];
      list.push(value);
      result[name] = list;
    } else {
      result[name] = value;
    }
  }
  if (text) result['#text'] = text;
  return result;
}

export function parseXml(text: string): ParseResult<Record<string, unknown>> {
  if (ENTITY_DECLARATION.test(text) || EXTERNAL_DOCTYPE.test(text)) {
    return { ok: false, error: 'XML with DTD entity or external DOCTYPE declarations is not processed for safety.' };
  }
  let doc: Document;
  try {
    doc = getParser().parseFromString(text, 'application/xml');
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const error = doc.getElementsByTagName('parsererror')[0];
  if (error) {
    const message = (error.textContent ?? 'Invalid XML').replace(/\s+/g, ' ').trim();
    return { ok: false, error: message.slice(0, 300) };
  }
  const root = doc.documentElement;
  if (!root) return { ok: false, error: 'XML document has no root element' };
  return { ok: true, value: { [root.nodeName]: elementToValue(root) } };
}
