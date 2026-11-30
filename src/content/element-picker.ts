/**
 * Point-and-click element picker. In `items` mode a click finds the repeating structure the
 * element belongs to and suggests fields; in `control` mode it picks a single clickable
 * control (such as a "Next" button) and builds a selector for it.
 */

import type { ElementPickResult, PickerResult } from '../types/messages';
import { clickableTarget, controlSelector, countMatches, extractRecords, findRepeatingItem, suggestFields } from './dom-extractor';
import { cleanText } from '../parsers/html-parser';

const OVERLAY_ID = '__wds-picker-overlay';
const LABEL_ID = '__wds-picker-label';
const MARK_ATTR = 'data-wds-highlight';

let active = false;
let hovered: Element | null = null;
let mode: 'items' | 'control' = 'items';
let onResult: ((result: PickerResult) => void) | null = null;
let onControl: ((result: ElementPickResult) => void) | null = null;
let onCancel: (() => void) | null = null;

const LABELS = {
  items: 'Website Data Scout: click an item you want to collect · Esc to cancel',
  control: 'Website Data Scout: click the "Next" button or link · Esc to cancel',
};

function overlay(): HTMLDivElement {
  let el = document.getElementById(OVERLAY_ID) as HTMLDivElement | null;
  if (!el) {
    el = document.createElement('div');
    el.id = OVERLAY_ID;
    Object.assign(el.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '2147483646',
      border: '2px solid #0b7a73',
      background: 'rgba(11, 122, 115, 0.14)',
      borderRadius: '3px',
      transition: 'all 60ms ease-out',
    });
    document.documentElement.appendChild(el);
  }
  return el;
}

function label(): HTMLDivElement {
  let el = document.getElementById(LABEL_ID) as HTMLDivElement | null;
  if (!el) {
    el = document.createElement('div');
    el.id = LABEL_ID;
    Object.assign(el.style, {
      position: 'fixed',
      top: '12px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#152036',
      color: '#fff',
      font: '13px/1.4 system-ui, sans-serif',
      padding: '8px 14px',
      borderRadius: '8px',
      boxShadow: '0 4px 14px rgba(0,0,0,.25)',
      pointerEvents: 'none',
    });
    document.documentElement.appendChild(el);
  }
  el.textContent = LABELS[mode];
  return el;
}

function isOurs(el: Element | null): boolean {
  return !!el && (el.id === OVERLAY_ID || el.id === LABEL_ID);
}

function onMove(event: MouseEvent) {
  const target = event.target as Element | null;
  if (!target || isOurs(target)) return;
  hovered = target;
  // In control mode, outline the whole button/link rather than the icon or text inside it.
  const rect = (mode === 'control' ? clickableTarget(target) : target).getBoundingClientRect();
  Object.assign(overlay().style, { top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px`, display: 'block' });
}

function onClick(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  const target = (hovered ?? event.target) as Element | null;
  if (!target) return;
  if (mode === 'control') {
    const control = clickableTarget(target);
    const selector = controlSelector(control);
    stopPicker();
    highlightAll(selector);
    onControl?.({ selector, text: cleanText(control.textContent || control.getAttribute('aria-label') || control.getAttribute('title')).slice(0, 80), matches: countMatches(document, selector) });
    return;
  }
  const repeating = findRepeatingItem(target);
  const itemSelector = repeating?.selector ?? '';
  const item = repeating?.item ?? target;
  const fields = suggestFields(item);
  const result: PickerResult = repeating
    ? { itemSelector, itemCount: repeating.count, fields, preview: extractRecords(document, itemSelector, fields).slice(0, 5), pageUrl: location.href }
    : { itemSelector: '', itemCount: 0, fields, preview: [], pageUrl: location.href };
  stopPicker();
  if (itemSelector) highlightAll(itemSelector);
  onResult?.(result);
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    stopPicker();
    onCancel?.();
  }
}

/** Suppress the page's own handlers while picking. */
function swallow(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}

export function startPicker(resultCallback: (result: PickerResult) => void, cancelCallback: () => void): void {
  begin('items', cancelCallback);
  onResult = resultCallback;
}

/** Picks one clickable control, e.g. the "Next" button used for pagination. */
export function startControlPicker(resultCallback: (result: ElementPickResult) => void, cancelCallback: () => void): void {
  begin('control', cancelCallback);
  onControl = resultCallback;
}

function begin(nextMode: typeof mode, cancelCallback: () => void): void {
  if (active) stopPicker();
  active = true;
  mode = nextMode;
  onResult = null;
  onControl = null;
  onCancel = cancelCallback;
  clearHighlights();
  label();
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('mousedown', swallow, true);
  document.addEventListener('mouseup', swallow, true);
  document.addEventListener('keydown', onKey, true);
}

export function stopPicker(): void {
  active = false;
  document.removeEventListener('mousemove', onMove, true);
  document.removeEventListener('click', onClick, true);
  document.removeEventListener('mousedown', swallow, true);
  document.removeEventListener('mouseup', swallow, true);
  document.removeEventListener('keydown', onKey, true);
  document.getElementById(OVERLAY_ID)?.remove();
  document.getElementById(LABEL_ID)?.remove();
  hovered = null;
}

export function clearHighlights(): void {
  document.querySelectorAll(`[${MARK_ATTR}]`).forEach((el) => {
    (el as HTMLElement).style.outline = el.getAttribute(MARK_ATTR) ?? '';
    el.removeAttribute(MARK_ATTR);
  });
}

export function highlightAll(selector: string): number {
  clearHighlights();
  let items: Element[] = [];
  try {
    items = Array.from(document.querySelectorAll(selector));
  } catch {
    return 0;
  }
  for (const el of items) {
    const html = el as HTMLElement;
    el.setAttribute(MARK_ATTR, html.style.outline);
    html.style.outline = '2px dashed #0b7a73';
  }
  items[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return items.length;
}
