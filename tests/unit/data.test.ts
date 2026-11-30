import { analyseValue } from '../../src/data/numeric-parser';
import { detectFields } from '../../src/data/field-detector';
import { normaliseRecords, standardiseName, defaultSelections } from '../../src/data/normaliser';
import { removeDuplicates, Deduplicator } from '../../src/data/deduplicator';
import { checkReplaySafety, parseBackgroundRequest } from '../../src/data/validators';

describe('numeric parsing', () => {
  it.each([
    ['$1,299.00', 1299, 'currency'],
    ['25 units', 25, 'quantity'],
    ['4.8', 4.8, 'decimal'],
    ['85%', 85, 'percentage'],
    ['A$20.50', 20.5, 'currency'],
    ['1,000', 1000, 'integer'],
    ['20 AUD', 20, 'currency'],
  ])('normalises %s', (input, value, type) => {
    const result = analyseValue(input);
    expect(result.value).toBe(value);
    expect(result.type).toBe(type);
  });

  it('preserves identifiers with leading zeros', () => {
    expect(analyseValue('00125')).toMatchObject({ value: null, type: 'identifier' });
    expect(analyseValue('2000', 'postcode')).toMatchObject({ value: null, type: 'identifier' });
    expect(analyseValue('12345678901234567890')).toMatchObject({ type: 'identifier' });
    expect(analyseValue(101, 'id')).toMatchObject({ type: 'identifier' });
    expect(analyseValue('ABC-123', 'sku').type).toBe('identifier');
  });

  it('leaves dates, URLs and text alone', () => {
    expect(analyseValue('2026-11-03T00:30:00Z').type).toBe('date');
    expect(analyseValue('https://example.com/a').type).toBe('url');
    expect(analyseValue('Product A').type).toBe('string');
  });
});

describe('field detection and normalisation', () => {
  const records = [
    { id: 101, name: '  Product A ', price: '$49.95', stock: '25 units', sku: '00125', meta: { rating: 4.5 } },
    { id: 102, name: 'Product B', price: '$79.95', stock: '12 units', sku: '00126', meta: { rating: 3 } },
  ];

  it('detects fields with types and units', () => {
    const fields = detectFields(records);
    const byPath = Object.fromEntries(fields.map((f) => [f.path, f]));
    expect(byPath.price).toMatchObject({ type: 'currency', currency: 'USD', numeric: true });
    expect(byPath.sku.type).toBe('identifier');
    expect(byPath['meta.rating'].type).toBe('decimal');
    expect(byPath.id.type).toBe('identifier');
  });

  it('normalises values and keeps identifiers as strings', () => {
    const { records: out, schema } = normaliseRecords(records, defaultSelections(records));
    expect(out[0]).toEqual({ id: '101', name: 'Product A', price: 49.95, stock: 25, sku: '00125', metaRating: 4.5 });
    expect(schema.find((f) => f.name === 'price')).toMatchObject({ type: 'number', unit: 'USD', sourcePath: 'price' });
  });

  it('renames fields, converts types and reports missing values', () => {
    const { records: out, warnings } = normaliseRecords([{ a: '1' }, { b: 2 }], [
      { path: 'a', outputName: 'alpha', type: 'number' },
      { path: 'b', outputName: 'beta', type: 'string' },
    ]);
    expect(out).toEqual([
      { alpha: 1, beta: null },
      { alpha: null, beta: '2' },
    ]);
    expect(warnings.length).toBe(2);
  });

  it('keeps raw values when requested', () => {
    const { records: out } = normaliseRecords([{ price: '$5.00' }], [{ path: 'price', outputName: 'price', type: 'auto' }], { preserveRaw: true });
    expect(out[0]).toEqual({ price: 5, _raw: { price: '$5.00' } });
  });

  it('standardises names', () => {
    expect(standardiseName('Product Title')).toBe('productTitle');
    expect(standardiseName('price.amount')).toBe('priceAmount');
    expect(standardiseName('total_count')).toBe('totalCount');
  });
});

describe('deduplication', () => {
  it('removes identical records regardless of key order', () => {
    const { records, duplicates } = removeDuplicates([{ a: 1, b: 2 }, { b: 2, a: 1 }, { a: 2 }], { mode: 'record', keys: [] });
    expect(records).toHaveLength(2);
    expect(duplicates).toBe(1);
  });

  it('dedupes by key fields and seeds existing keys', () => {
    const d = new Deduplicator({ mode: 'keys', keys: ['id'] });
    expect(d.check({ id: 1, v: 'a' }).duplicate).toBe(false);
    expect(d.check({ id: 1, v: 'b' }).duplicate).toBe(true);
    const seeded = new Deduplicator({ mode: 'keys', keys: ['id'] }, [d.check({ id: 2 }).key]);
    expect(seeded.check({ id: 2, other: true }).duplicate).toBe(true);
  });
});

describe('replay safety and message validation', () => {
  it('allows GET and read-only GraphQL queries only', () => {
    expect(checkReplaySafety('GET', undefined, false).ok).toBe(true);
    expect(checkReplaySafety('DELETE', undefined, false).ok).toBe(false);
    expect(checkReplaySafety('PUT', undefined, false).ok).toBe(false);
    expect(checkReplaySafety('PATCH', undefined, false).ok).toBe(false);
    expect(checkReplaySafety('POST', '{"a":1}', false).ok).toBe(false);
    expect(checkReplaySafety('POST', '{"query":"query Products { products { id } }"}', true).ok).toBe(true);
    expect(checkReplaySafety('POST', '{"query":"mutation AddToCart { add(id: 1) }"}', true).ok).toBe(false);
    expect(checkReplaySafety('POST', '{"operationName":"X","extensions":{"persistedQuery":{}}}', true).ok).toBe(false);
  });

  it('rejects malformed background messages', () => {
    expect(parseBackgroundRequest({ type: 'job:pause', jobId: 'x' })).not.toBeNull();
    expect(parseBackgroundRequest({ type: 'job:pause' })).toBeNull();
    expect(parseBackgroundRequest({ type: 'job:start', config: { mode: 'api' }, isTest: false })).toBeNull();
    expect(parseBackgroundRequest('hello')).toBeNull();
  });
});
