import { buildExport, buildFilename, DEFAULT_EXPORT_OPTIONS } from '../../src/export/json-exporter';
import { exportEnvelopeSchema } from '../../src/export/export-schema';
import type { StoredRecord } from '../../src/types/record';
import { makeJob } from '../fixtures/jobs';

const stored = (raws: unknown[]): StoredRecord[] =>
  raws.map((raw, seq) => ({ jobId: 'job-1', seq, raw, sourceUrl: 'https://example.com/api/products?page=1&token=SECRET', page: 1, dedupeKey: String(seq) }));

describe('JSON export', () => {
  const job = makeJob({ fields: [{ path: 'id', outputName: 'id', type: 'auto' }, { path: 'name', outputName: 'name', type: 'auto' }, { path: 'price', outputName: 'price', type: 'auto' }] });
  const records = stored([
    { id: 101, name: 'Product A', price: '49.95', secret: 'x' },
    { id: 102, name: 'Product "B" – ünïcødé', price: 79.95, secret: 'y' },
  ]);

  it('produces a valid envelope with metadata, schema and records', () => {
    const result = buildExport(job, records, DEFAULT_EXPORT_OPTIONS);
    const parsed = JSON.parse(result.json);
    expect(exportEnvelopeSchema.safeParse(parsed).success).toBe(true);
    expect(parsed.metadata).toMatchObject({ tool: 'Website Data Scout', sourceWebsite: 'https://example.com', recordCount: 2, sourceType: 'API', responseFormat: 'JSON' });
    expect(parsed.configuration).toMatchObject({ endpoint: '/api/products?page={page}', method: 'GET', paginationType: 'page', parameter: 'page', start: 1, increment: 1 });
    expect(parsed.records).toEqual([
      { id: '101', name: 'Product A', price: 49.95 },
      { id: '102', name: 'Product "B" – ünïcødé', price: 79.95 },
    ]);
    expect(parsed.schema.fields.map((f: { name: string }) => f.name)).toEqual(['id', 'name', 'price']);
    expect(result.filename).toMatch(/^website-data-scout-example-com-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it('exports a records-only array when requested', () => {
    const parsed = JSON.parse(buildExport(job, records, { ...DEFAULT_EXPORT_OPTIONS, structure: 'records' }).json);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
  });

  it('can export all detected fields', () => {
    const parsed = JSON.parse(buildExport(job, records, { ...DEFAULT_EXPORT_OPTIONS, fields: 'all' }).json);
    expect(Object.keys(parsed.records[0])).toEqual(['id', 'name', 'price', 'secret']);
  });

  it('handles empty results', () => {
    const result = buildExport(job, [], DEFAULT_EXPORT_OPTIONS);
    const parsed = JSON.parse(result.json);
    expect(parsed.records).toEqual([]);
    expect(parsed.metadata.recordCount).toBe(0);
    expect(parsed.warnings).toContain('No records were collected.');
  });

  it('excludes credentials and session tokens', () => {
    const secretJob = makeJob({ url: 'https://example.com/api/products?page=1&api_key=SECRET123', headers: [{ name: 'accept', value: 'application/json' }] });
    const json = buildExport(secretJob, records, { ...DEFAULT_EXPORT_OPTIONS, includeSource: true }).json;
    expect(json).not.toContain('SECRET');
  });

  it('supports compact output', () => {
    const json = buildExport(job, records, { ...DEFAULT_EXPORT_OPTIONS, pretty: false }).json;
    expect(json).not.toContain('\n');
  });

  it('builds safe filenames', () => {
    expect(buildFilename('https://www.shop.example.co.uk', new Date('2026-11-03T10:00:00Z'))).toBe('website-data-scout-shop-example-co-uk-2026-11-03.json');
  });
});
