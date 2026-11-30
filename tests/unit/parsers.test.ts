import { detectFormat } from '../../src/parsers/format-detector';
import { findPaginationHints, findRecordCollections, parseJson } from '../../src/parsers/json-parser';
import { parseXml } from '../../src/parsers/xml-parser';
import { parseCsv } from '../../src/parsers/csv-parser';
import { extractTables, parseHtml } from '../../src/parsers/html-parser';

describe('format detection', () => {
  it('uses the content type', () => {
    expect(detectFormat({ mimeType: 'application/json; charset=utf-8', body: '{"a":1}' })).toBe('json');
    expect(detectFormat({ mimeType: 'application/ld+json', body: '{"@type":"Product"}' })).toBe('json-ld');
    expect(detectFormat({ mimeType: 'text/csv', body: 'a,b\n1,2' })).toBe('csv');
    expect(detectFormat({ mimeType: 'application/xml', body: '<a><b>1</b></a>' })).toBe('xml');
    expect(detectFormat({ mimeType: 'text/html', body: '<!doctype html><html><body></body></html>' })).toBe('html');
    expect(detectFormat({ mimeType: 'image/png', body: 'xx' })).toBe('binary');
    expect(detectFormat({ mimeType: 'application/json', body: '' })).toBe('empty');
  });

  it('detects incorrectly labelled JSON and XML from the body', () => {
    expect(detectFormat({ mimeType: 'text/html', body: '{"results":[{"id":1}]}' })).toBe('json');
    expect(detectFormat({ mimeType: 'text/plain', body: '[1,2,3]' })).toBe('json');
    expect(detectFormat({ mimeType: 'text/html', body: '<?xml version="1.0"?><items><item/></items>' })).toBe('xml');
    expect(detectFormat({ mimeType: '', body: ")]}'\n{\"a\":1}" })).toBe('json');
  });

  it('recognises GraphQL responses', () => {
    expect(detectFormat({ mimeType: 'application/json', body: '{"data":{"products":[]}}', graphqlRequest: true })).toBe('graphql');
    expect(detectFormat({ mimeType: 'application/json', body: '{"data":{"x":1}}' })).toBe('graphql');
  });
});

describe('JSON parsing', () => {
  const response = { page: 1, total: 120, results: [{ id: 101, name: 'Product A', price: 49.95 }, { id: 102, name: 'Product B', price: 79.95 }] };

  it('suggests "results" as the primary record collection', () => {
    expect(findRecordCollections(response)[0].path).toEqual(['results']);
  });

  it('handles root arrays and nested collections', () => {
    expect(findRecordCollections([{ a: 1 }, { a: 2 }])[0].path).toEqual([]);
    const nested = { data: { search: { edges: [{ node: { id: 1 } }, { node: { id: 2 } }, { node: { id: 3 } }] } } };
    expect(findRecordCollections(nested)[0].path).toEqual(['data', 'search', 'edges']);
  });

  it('finds pagination metadata', () => {
    const hints = findPaginationHints({ ...response, pageInfo: { hasNextPage: true, endCursor: 'abc' } });
    const kinds = hints.map((h) => `${h.kind}:${h.path.join('.')}`);
    expect(kinds).toContain('total:total');
    expect(kinds).toContain('cursor:pageInfo.endCursor');
    expect(kinds).toContain('hasMore:pageInfo.hasNextPage');
  });

  it('reports invalid JSON', () => {
    const result = parseJson('{"a": ');
    expect(result.ok).toBe(false);
  });
});

describe('XML parsing', () => {
  it('converts repeating elements into arrays', () => {
    const xml = `<products><product><id>101</id><name>Product A</name><price>49.95</price></product><product><id>102</id><name>Product B</name><price>79.95</price></product></products>`;
    const result = parseXml(xml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      products: [
        { id: '101', name: 'Product A', price: '49.95' },
        { id: '102', name: 'Product B', price: '79.95' },
      ],
    });
  });

  it('keeps attributes, text and nested elements', () => {
    const result = parseXml('<feed version="2"><item sku="A1">Hello<tag>x</tag><tag>y</tag></item></feed>');
    expect(result.ok && result.value).toEqual({ feed: { '@version': '2', item: { '@sku': 'A1', tag: ['x', 'y'], '#text': 'Hello' } } });
  });

  it('reports parser errors and refuses entity declarations', () => {
    expect(parseXml('<a><b></a>').ok).toBe(false);
    const xxe = '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>';
    const result = parseXml(xxe);
    expect(result.ok).toBe(false);
  });
});

describe('CSV and HTML', () => {
  it('parses quoted CSV', () => {
    const result = parseCsv('name,price\n"Widget, large",9.99\n"Say ""hi""",1');
    expect(result.ok && result.value).toEqual([
      { name: 'Widget, large', price: '9.99' },
      { name: 'Say "hi"', price: '1' },
    ]);
  });

  it('extracts HTML tables without executing scripts', () => {
    const doc = parseHtml('<table><tr><th>Name</th><th>Price</th></tr><tr><td>A</td><td>$1</td></tr></table><script>window.hacked = true</script>');
    expect(doc.ok).toBe(true);
    if (!doc.ok) return;
    expect(extractTables(doc.value)[0].rows).toEqual([{ Name: 'A', Price: '$1' }]);
    expect((window as unknown as { hacked?: boolean }).hacked).toBeUndefined();
  });
});
