/**
 * Classifies values and normalises numeric text ("$1,299.00", "85%", "25 units").
 * Identifiers such as "00125", SKUs and postcodes are never converted to numbers.
 */

import type { DetectedType, NumericAnalysis } from '../types/record';

const IDENTIFIER_NAME = /(^|[_\-.\s])(id|ids|uuid|guid|sku|upc|ean|isbn|gtin|code|zip|zipcode|postcode|postal|postal_?code|phone|tel|mobile|account|ref|reference|serial|barcode|asin|mpn)$|^(id|sku|zip|postcode)/i;
const CURRENCY_SYMBOLS: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₩': 'KRW', '₽': 'RUB', '₪': 'ILS', '₫': 'VND', '฿': 'THB' };
const CURRENCY_CODES = /^(AUD|USD|EUR|GBP|CAD|NZD|JPY|CNY|INR|CHF|SEK|NOK|DKK|SGD|HKD|ZAR|BRL|MXN|KRW)$/i;
const PREFIXED_DOLLAR = /^(A|AU|US|C|CA|NZ|S|HK)\$$/i;
const PREFIX_TO_CODE: Record<string, string> = { A: 'AUD', AU: 'AUD', US: 'USD', C: 'CAD', CA: 'CAD', NZ: 'NZD', S: 'SGD', HK: 'HKD' };
const QUANTITY_UNITS =
  /^(units?|items?|pcs|pieces?|pack|packs|kg|g|mg|lb|lbs|oz|t|km|m|cm|mm|in|inch(es)?|ft|feet|mi|miles?|ml|l|litres?|liters?|gal|reviews?|ratings?|stars?|votes?|views?|sold|left|in stock|people|users?|min|mins|minutes?|h|hrs?|hours?|days?|kb|mb|gb|tb|w|kw|v|mah)$/i;
const NUMBER_PART = /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const URL_LIKE = /^(https?:\/\/|\/\/|\/[\w-])/i;

export function isIdentifierName(fieldName: string | undefined): boolean {
  return !!fieldName && IDENTIFIER_NAME.test(fieldName.split('.').pop() ?? fieldName);
}

function toNumber(text: string): number | null {
  if (!NUMBER_PART.test(text)) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function numberType(n: number): DetectedType {
  return Number.isInteger(n) ? 'integer' : 'decimal';
}

/** Analyses a single value. `fieldName` helps recognise identifiers. */
export function analyseValue(raw: unknown, fieldName?: string): NumericAnalysis {
  const idField = isIdentifierName(fieldName);
  if (raw === null || raw === undefined) return { original: raw, value: null, type: 'null', confidence: 1 };
  if (typeof raw === 'boolean') return { original: raw, value: null, type: 'boolean', confidence: 1 };
  if (typeof raw === 'number') {
    if (idField) return { original: raw, value: null, type: 'identifier', confidence: 0.8 };
    return { original: raw, value: raw, type: numberType(raw), confidence: 1 };
  }
  if (Array.isArray(raw)) return { original: raw, value: null, type: 'array', confidence: 1 };
  if (typeof raw === 'object') return { original: raw, value: null, type: 'object', confidence: 1 };

  const text = String(raw).trim();
  if (text === '') return { original: raw, value: null, type: 'null', confidence: 0.6 };
  if (/^(true|false)$/i.test(text)) return { original: raw, value: null, type: 'boolean', confidence: 0.7 };

  // Digit strings: identifiers when they carry leading zeros, are very long, or the field is id-like.
  if (/^\d+$/.test(text)) {
    if ((text.length > 1 && text.startsWith('0')) || text.length > 15 || idField) {
      return { original: raw, value: null, type: 'identifier', confidence: 0.9 };
    }
    return { original: raw, value: Number(text), type: 'integer', confidence: 0.9 };
  }
  if (idField) return { original: raw, value: null, type: 'identifier', confidence: 0.7 };
  if (ISO_DATE.test(text)) return { original: raw, value: null, type: 'date', confidence: 0.9 };
  if (URL_LIKE.test(text)) return { original: raw, value: null, type: 'url', confidence: 0.9 };

  const plain = toNumber(text);
  if (plain !== null) return { original: raw, value: plain, type: numberType(plain), confidence: 0.9 };

  // Percentages: "85%", "12.5 %"
  const pct = text.match(/^([+-]?[\d,]*\.?\d+)\s?%$/);
  if (pct) {
    const n = toNumber(pct[1]);
    if (n !== null) return { original: raw, value: n, type: 'percentage', unit: '%', confidence: 0.95 };
  }

  // Currency: "$1,299.00", "A$20", "€ 5,00"? (comma decimals are ambiguous and left alone), "20 AUD", "USD 20"
  const currency = text.match(/^([^\d\s+-]{1,3}\$?|[A-Z]{3})?\s?([+-]?[\d,]*\.?\d+)\s?([A-Z]{3}|[^\d\s]{1})?$/i);
  if (currency) {
    const [, prefix = '', amount, suffix = ''] = currency;
    const n = toNumber(amount.replace(/^\+/, ''));
    const code = resolveCurrency(prefix) ?? resolveCurrency(suffix);
    if (n !== null && code) return { original: raw, value: n, type: 'currency', currency: code, unit: code, confidence: 0.9 };
  }

  // Quantities with units: "25 units", "1.5kg", "4.8 stars"
  const qty = text.match(/^([+-]?[\d,]*\.?\d+)\s?([a-zA-Z][a-zA-Z ]{0,10})$/);
  if (qty && QUANTITY_UNITS.test(qty[2].trim())) {
    const n = toNumber(qty[1]);
    if (n !== null) return { original: raw, value: n, type: 'quantity', unit: qty[2].trim().toLowerCase(), confidence: 0.85 };
  }

  return { original: raw, value: null, type: 'string', confidence: 0.8 };
}

function resolveCurrency(token: string): string | undefined {
  const t = token.trim();
  if (!t) return undefined;
  if (CURRENCY_SYMBOLS[t]) return CURRENCY_SYMBOLS[t];
  if (PREFIXED_DOLLAR.test(t)) return PREFIX_TO_CODE[t.slice(0, -1).toUpperCase()];
  if (CURRENCY_CODES.test(t)) return t.toUpperCase();
  return undefined;
}

export const NUMERIC_TYPES: DetectedType[] = ['integer', 'decimal', 'currency', 'percentage', 'quantity'];

export function isNumericType(type: DetectedType): boolean {
  return NUMERIC_TYPES.includes(type);
}
