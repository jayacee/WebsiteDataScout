import { createJob } from '../../src/background/job-manager';
import { applyTransform, applyTransformsAndFilters } from '../../src/data/transforms';
import { toCsv, toNdjson, toXlsx, zipStore } from '../../src/export/tabular';
import { buildExport, DEFAULT_EXPORT_OPTIONS } from '../../src/export/json-exporter';
import { compareRuns, describeChanges, matchKey } from '../../src/scheduling/diff';
import { exportTemplatesFile, parseTemplatesFile, type SavedTemplate } from '../../src/storage/templates';
import { runDomJob } from '../../src/scraper/dom-scraper';
import { toPython, generatePythonScript } from '../../src/export/python-generator';
import type { StoredRecord } from '../../src/types/record';
import { makeJob } from '../fixtures/jobs';
import { badgeFor, isMissedRun } from '../../src/scheduling/status';
import type { Schedule } from '../../src/scheduling/schedules';

describe('job limits', () => {
  it('uses the configured limits as-is (no plan caps)', () => {
    const job = createJob(makeJob({ maxRecords: 50_000, maxRequests: 500 }).config, false);
    expect(job.config.limits).toMatchObject({ maxRecords: 50_000, maxRequests: 500 });
    expect(job.warnings).toEqual([]);
  });

  it('keeps test runs small', () => {
    const job = createJob(makeJob({ maxRecords: 50_000, maxRequests: 500 }).config, true);
    expect(job.config.limits).toMatchObject({ maxRecords: 100, maxRequests: 2 });
  });
});

describe('transformations and filters', () => {
  it.each([
    [{ op: 'regex', arg: 'SKU-(\\d+)' }, 'Item SKU-123 red', '123'],
    [{ op: 'regex', arg: '(\\w+)@(\\w+)', arg2: '2' }, 'me@host', 'host'],
    [{ op: 'replace', arg: 'USD', arg2: '' }, '5 USD', '5 '],
    [{ op: 'split', arg: '|' }, 'a| b |c', ['a', 'b', 'c']],
    [{ op: 'lowercase' }, 'ABC', 'abc'],
    [{ op: 'prefix', arg: 'https://x.com' }, '/a', 'https://x.com/a'],
    [{ op: 'default', arg: 'n/a' }, null, 'n/a'],
    [{ op: 'round', arg: '1' }, 3.14159, 3.1],
    [{ op: 'number' }, '$1,299.50', 1299.5],
  ] as const)('%o on %o', (rule, input, expected) => {
    expect(applyTransform(input, { field: 'f', ...rule })).toEqual(expected);
  });

  it('filters records and reports problems', () => {
    const records = [
      { name: 'Alpha', price: 10 },
      { name: 'Beta', price: 25 },
      { name: 'Gamma', price: null },
    ];
    const { records: kept, warnings } = applyTransformsAndFilters(records, [{ field: 'name', op: 'uppercase' }], [
      { field: 'price', op: 'gt', value: '5' },
      { field: 'name', op: 'notContains', value: 'beta' },
    ]);
    expect(kept).toEqual([{ name: 'ALPHA', price: 10 }]);
    expect(warnings.join(' ')).toMatch(/2 record\(s\) were removed/);
    expect(applyTransformsAndFilters(records, [{ field: 'missing', op: 'lowercase' }]).warnings[0]).toMatch(/no such output field/);
    expect(applyTransformsAndFilters(records, [], [{ field: 'name', op: 'regex', value: '(' }]).warnings[0]).toMatch(/Invalid filter/);
  });

  it('are applied by the exporter, and can be switched off', () => {
    const job = makeJob({ fields: [{ path: 'name', outputName: 'name', type: 'auto' }] });
    job.config.transforms = [{ field: 'name', op: 'uppercase' }];
    const stored: StoredRecord[] = [{ jobId: 'job-1', seq: 0, raw: { name: 'abc' }, sourceUrl: 'https://example.com', page: 1, dedupeKey: 'a' }];
    expect(JSON.parse(buildExport(job, stored, { ...DEFAULT_EXPORT_OPTIONS, structure: 'records' }).json)).toEqual([{ name: 'ABC' }]);
    const raw = buildExport(job, stored, { ...DEFAULT_EXPORT_OPTIONS, structure: 'records', applyRules: false });
    expect(JSON.parse(raw.json)).toEqual([{ name: 'abc' }]);
  });
});

describe('CSV, NDJSON and Excel', () => {
  const records = [
    { id: '001', name: 'Widget, "large"', price: 9.5, tags: ['a', 'b'] },
    { id: '002', name: '=HYPERLINK("x")', price: -3, extra: true },
  ];

  it('writes RFC 4180 CSV with a BOM and neutralises formulas', () => {
    const csv = toCsv(records);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('id,name,price,tags,extra');
    expect(lines[1]).toBe('001,"Widget, ""large""",9.5,"[""a"",""b""]",');
    expect(lines[2]).toBe(`002,"'=HYPERLINK(""x"")",-3,,true`);
  });

  it('writes NDJSON', () => {
    expect(toNdjson(records).trim().split('\n').map((l) => JSON.parse(l))).toEqual(records);
  });

  it('writes a valid stored ZIP for .xlsx', () => {
    const zip = toXlsx(records);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.byteLength - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(5);
    const text = new TextDecoder().decode(zip);
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('<c r="C2"><v>9.5</v></c>');
    expect(text).toContain('Widget, &quot;large&quot;');
    expect(text).toContain('<c r="E3" t="b"><v>1</v></c>');
  });

  it('computes correct CRCs', () => {
    const zip = zipStore([{ name: 'a.txt', data: new TextEncoder().encode('hello') }]);
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0x3610a686); // crc32("hello")
  });

  it('are produced by the exporter', () => {
    const job = makeJob();
    const stored: StoredRecord[] = records.map((raw, seq) => ({ jobId: 'job-1', seq, raw, sourceUrl: '', page: 1, dedupeKey: String(seq) }));
    const result = buildExport(job, stored, { ...DEFAULT_EXPORT_OPTIONS, format: 'xlsx' });
    expect(result.file.filename).toMatch(/\.xlsx$/);
    expect(result.file.data).toBeInstanceOf(Uint8Array);
    expect(buildExport(job, stored, { ...DEFAULT_EXPORT_OPTIONS, format: 'csv' }).file.mime).toMatch(/text\/csv/);
  });
});

describe('change detection', () => {
  const before = [
    { id: 1, price: 10 },
    { id: 2, price: 20 },
    { id: 3, price: 30 },
  ];
  const after = [
    { id: 1, price: 10 },
    { id: 2, price: 25 },
    { id: 4, price: 40 },
  ];

  it('matches records by key fields', () => {
    const c = compareRuns(before, after, ['id'], 'job-0');
    expect(c).toMatchObject({ added: 1, changed: 1, removed: 1, unchanged: 1 });
    expect(c.addedKeys).toEqual([matchKey({ id: 4 }, ['id'])]);
    expect(describeChanges(c)).toBe('1 new, 1 changed, 1 removed (1 unchanged) since the previous run.');
  });

  it('compares whole records without keys', () => {
    expect(compareRuns(before, after, [])).toMatchObject({ added: 2, changed: 0, removed: 2, unchanged: 1 });
    expect(describeChanges(compareRuns([], after, []))).toMatch(/First run/);
  });
});

describe('template files', () => {
  const template: SavedTemplate = { id: 't1', name: 'Products', origin: 'https://example.com', config: (({ tabId: _t, ...rest }) => rest)(makeJob().config), createdAt: '2026-01-01' };

  it('round-trip through export and import', () => {
    const [imported] = parseTemplatesFile(exportTemplatesFile([template]));
    expect(imported).toMatchObject({ name: 'Products', origin: 'https://example.com' });
    expect(imported.id).not.toBe('t1');
    expect(imported.config.api?.endpointTemplate).toBe('/api/products?page={page}');
  });

  it('reject invalid files', () => {
    expect(() => parseTemplatesFile('nope')).toThrow(/not valid JSON/);
    expect(() => parseTemplatesFile('{"templates": []}')).toThrow(/not a Website Data Scout/);
    const bad = JSON.stringify({ format: 'website-data-scout-templates', version: 1, templates: [{ name: 'x', origin: 'y', config: { mode: 'api' } }] });
    expect(() => parseTemplatesFile(bad)).toThrow(/Template 1 is invalid/);
  });
});

describe('multi-level page scraping', () => {
  it('opens the first URL, visits each one and keeps going past empty pages', async () => {
    const job = makeJob();
    job.mode = 'dom';
    const urls = ['https://x.com/p/1', 'https://x.com/p/2', 'https://x.com/p/3'];
    job.config = { ...job.config, mode: 'dom', api: undefined, dom: { pageUrl: urls[0], itemSelector: 'main', fields: [{ name: 'title', selector: 'h1' }], pagination: { type: 'url-list', urls, start: 1, increment: 1, maxPages: 1, waitMs: 0 } } };
    const visited: string[] = [];
    let current = '';
    const pages: Record<string, string[]> = { [urls[0]]: ['One'], [urls[1]]: [], [urls[2]]: ['Three'] };
    const result = await runDomJob(job, {
      prepare: async () => void visited.push((current = urls[0])),
      extractPage: async () => ({ records: pages[current].map((title) => ({ title })), url: current }),
      paginate: async (i) => {
        if (!urls[i]) return { ok: false, reason: 'done' };
        visited.push((current = urls[i]));
        return { ok: true };
      },
      storeRecords: async () => undefined,
      persist: async () => undefined,
      control: () => null,
      sleep: async () => undefined,
    });
    expect(visited).toEqual(urls);
    expect(result.recordsCollected).toBe(2);
    expect(result.stopReason).toBe('Visited 3 URLs.');
  });
});

describe('Python generation', () => {
  it('writes Python literals', () => {
    expect(toPython({ a: true, b: null, c: [1, 'x'], d: 'quote " and \\ and é' })).toBe('{\n    "a": True,\n    "b": None,\n    "c": [1, "x"],\n    "d": "quote \\" and \\\\ and é",\n}');
  });

  it('leaves credentials and the tab id out of the script', () => {
    const config = makeJob({ url: 'https://example.com/api/products?page=1&api_key=SECRET' }).config;
    const { code, filename } = generatePythonScript(config);
    expect(filename).toBe('scrape_example_com.py');
    expect(code).not.toContain('SECRET');
    expect(code).not.toContain('"tabId"');
    expect(code).toContain('def main():');
  });
});

describe('scheduled scraping status', () => {
  const schedule = (o: Partial<Schedule> = {}): Schedule => ({
    id: 's1',
    name: '/api/products',
    origin: 'https://example.com',
    config: makeJob().config,
    intervalMinutes: 60,
    enabled: true,
    matchKeys: [],
    notify: false,
    createdAt: '2026-11-01T00:00:00Z',
    ...o,
  });

  it('shows ON while a schedule is enabled, RUN while one runs, and the number of unseen changes', () => {
    expect(badgeFor([]).text).toBe('');
    expect(badgeFor([schedule({ enabled: false })]).text).toBe('');
    expect(badgeFor([schedule(), schedule({ id: 's2' })])).toMatchObject({ text: 'ON', title: expect.stringMatching(/2 schedules/) });
    expect(badgeFor([schedule({ unseenChanges: 3 })]).text).toBe('3');
    expect(badgeFor([schedule()], { scheduleId: 's1', name: 'Products', startedAt: '' })).toMatchObject({ text: 'RUN', title: expect.stringMatching(/Products/) });
  });

  it('treats alarms that fire long after they were due as missed runs', () => {
    const now = Date.parse('2026-11-30T10:00:00Z');
    expect(isMissedRun(now - 30_000, now)).toBe(false);
    expect(isMissedRun(now - 9 * 60_000, now)).toBe(false);
    expect(isMissedRun(now - 3 * 3_600_000, now)).toBe(true);
  });
});
