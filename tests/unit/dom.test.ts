import { clickableTarget, controlSelector, countMatches, extractRecords, findRepeatingItem, readField, suggestFields, summariseTables, uniqueSelector, isUnstableClass } from '../../src/content/dom-extractor';
import { runDomJob } from '../../src/scraper/dom-scraper';
import type { StoredRecord } from '../../src/types/record';
import { makeJob } from '../fixtures/jobs';

const CARDS = `
<main>
  <div class="grid">
    ${[1, 2, 3, 4]
      .map(
        (n) => `<article class="product-card css-1x2y3z">
      <img src="/img/${n}.png" alt="Item ${n} photo">
      <h3 class="product-title"><a href="/products/${n}">Item ${n}</a></h3>
      <span class="product-price">$${n}.99</span>
      <span class="stock">${n * 5} units</span>
    </article>`,
      )
      .join('')}
  </div>
  <table id="prices"><thead><tr><th>SKU</th><th>Price</th></tr></thead><tbody><tr><td>001</td><td>$5</td></tr><tr><td>002</td><td>$6</td></tr></tbody></table>
</main>`;

beforeEach(() => {
  document.body.innerHTML = CARDS;
});

describe('DOM extraction', () => {
  it('finds the repeating card from a clicked inner element', () => {
    const price = document.querySelector('.product-price')!;
    const found = findRepeatingItem(price);
    expect(found).not.toBeNull();
    expect(found!.count).toBe(4);
    expect(found!.selector).toMatch(/article\.product-card$/);
    expect(found!.selector).not.toContain('css-');
  });

  it('suggests fields including links and images', () => {
    const item = document.querySelector('article')!;
    const fields = suggestFields(item);
    const selectors = fields.map((f) => f.selector);
    expect(selectors.some((s) => s.endsWith('@href'))).toBe(true);
    expect(selectors.some((s) => s.endsWith('@src'))).toBe(true);
    const records = extractRecords(document, findRepeatingItem(item)!.selector, fields);
    expect(records).toHaveLength(4);
    const values = Object.values(records[1]);
    expect(values).toContain('Item 2');
    expect(values).toContain('$2.99');
    expect(values).toContain('http://localhost:3000/products/2');
  });

  it('extracts with configured selectors and @attributes', () => {
    const records = extractRecords(document, '.product-card', [
      { name: 'name', selector: '.product-title' },
      { name: 'url', selector: 'a@href' },
      { name: 'image', selector: 'img@src' },
      { name: 'alt', selector: 'img@alt' },
      { name: 'missing', selector: '.nope' },
    ]);
    expect(records[0]).toEqual({ name: 'Item 1', url: 'http://localhost:3000/products/1', image: 'http://localhost:3000/img/1.png', alt: 'Item 1 photo', missing: '' });
  });

  it('does not read arbitrary attributes such as event handlers', () => {
    document.body.innerHTML = '<div class="x" onclick="steal()">a</div>';
    expect(readField(document.querySelector('.x')!, '@onclick')).toBe('');
  });

  it('summarises tables with ready-made selectors', () => {
    const [table] = summariseTables(document);
    expect(table.headers).toEqual(['SKU', 'Price']);
    expect(table.rowCount).toBe(2);
    expect(extractRecords(document, table.itemSelector, table.fields)).toEqual([
      { sku: '001', price: '$5' },
      { sku: '002', price: '$6' },
    ]);
  });

  it('generates unique selectors and skips generated classes', () => {
    const el = document.querySelectorAll('.product-price')[2];
    expect(document.querySelectorAll(uniqueSelector(el))).toHaveLength(1);
    expect(document.querySelector(uniqueSelector(el))).toBe(el);
    expect(isUnstableClass('css-1x2y3z')).toBe(true);
    expect(isUnstableClass('a1b2c3')).toBe(true);
    expect(isUnstableClass('is-active')).toBe(true);
    expect(isUnstableClass('product-card')).toBe(false);
    expect(isUnstableClass('col2')).toBe(false);
  });
});

describe('DOM job runner', () => {
  const domJob = (type: 'none' | 'next-click', maxPages = 5) => {
    const job = makeJob();
    job.mode = 'dom';
    job.config = {
      ...job.config,
      mode: 'dom',
      api: undefined,
      dom: { pageUrl: 'https://example.com/list', itemSelector: '.item', fields: [{ name: 'name', selector: '' }], pagination: { type, nextSelector: '.next', start: 1, increment: 1, maxPages, waitMs: 0 } },
    };
    return job;
  };

  const deps = (pages: string[][], nextAvailable = (i: number) => i < pages.length - 1) => {
    let page = 0;
    const stored: StoredRecord[] = [];
    return {
      stored,
      deps: {
        extractPage: async () => ({ records: pages[page].map((name) => ({ name })), url: `https://example.com/list?page=${page + 1}` }),
        paginate: async () => {
          if (!nextAvailable(page)) return { ok: false as const, reason: 'The next-page control is disabled — reached the last page.' };
          page++;
          return { ok: true as const };
        },
        storeRecords: async (r: StoredRecord[]) => void stored.push(...r),
        persist: async () => undefined,
        control: () => null,
        sleep: async () => undefined,
      },
    };
  };

  it('extracts multiple pages until the next control is unavailable', async () => {
    const h = deps([['a', 'b'], ['c', 'd'], ['e']]);
    const job = await runDomJob(domJob('next-click'), h.deps);
    expect(job.status).toBe('completed');
    expect(job.recordsCollected).toBe(5);
    expect(job.pagesFetched).toBe(3);
    expect(job.stopReason).toMatch(/last page/);
  });

  it('is bounded by the maximum number of pages', async () => {
    const h = deps(Array.from({ length: 20 }, (_, i) => [`x${i}`]), () => true);
    const job = await runDomJob(domJob('next-click', 4), h.deps);
    expect(job.pagesFetched).toBe(4);
  });

  it('stops when pagination yields no new records', async () => {
    const h = deps(Array.from({ length: 10 }, () => ['same']), () => true);
    const job = await runDomJob(domJob('next-click', 10), h.deps);
    expect(job.recordsCollected).toBe(1);
    expect(job.stopReason).toMatch(/no new records/);
  });

  it('fails clearly when nothing matches', async () => {
    const h = deps([[]]);
    const job = await runDomJob(domJob('none'), h.deps);
    expect(job.status).toBe('failed');
    expect(job.stopReason).toMatch(/No items matched/);
  });
});

describe('next-button selector from a click', () => {
  const pick = (html: string, target: string) => {
    document.body.innerHTML = html;
    return controlSelector(document.querySelector(target)!);
  };

  it('prefers rel="next"', () => {
    expect(pick('<nav><a href="?p=1" rel="prev">Prev</a><a href="?p=3" rel="next">Next</a></nav>', 'a[rel=next]')).toBe('a[rel~="next"]');
  });

  it('uses the clickable ancestor of an icon inside the button', () => {
    const selector = pick('<div class="pager"><button aria-label="Next page"><svg></svg><span class="icon">›</span></button></div>', '.icon');
    expect(selector).toBe('button[aria-label="Next page"]');
  });

  it('uses a "next" class rather than a position', () => {
    const selector = pick('<ul class="pagination"><li><a class="page-link">1</a></li><li><a class="page-link next-link" href="#">»</a></li></ul>', '.next-link');
    expect(selector).toBe('a.next-link');
  });

  it('scopes generic classes to the pagination container', () => {
    const html = '<a class="btn" href="/cart">Cart</a><div class="pagination"><a class="btn" href="?p=1">1</a><a class="btn" id="x" href="?p=2">Next</a></div>';
    document.body.innerHTML = html;
    const el = document.querySelectorAll('.pagination a')[1];
    const selector = controlSelector(el);
    expect(document.querySelector(selector)).toBe(el);
    expect(selector).not.toMatch(/nth-of-type/);
  });

  it('keeps working when a "Previous" link appears on the next page', () => {
    const page1 = '<nav class="pagination"><a class="next" href="?page=2" rel="next">Next</a></nav>';
    const selector = pick(page1, '.next');
    document.body.innerHTML = '<nav class="pagination"><a href="?page=1" rel="prev">Previous</a><a class="next" href="?page=3" rel="next">Next</a></nav>';
    expect(document.querySelector(selector)?.textContent).toBe('Next');
  });

  it('falls back to a unique selector when nothing meaningful is available', () => {
    document.body.innerHTML = '<div><span>a</span><span>b</span></div>';
    const el = document.querySelectorAll('span')[1];
    expect(document.querySelector(controlSelector(el))).toBe(el);
  });

  it('finds the clickable target and counts matches', () => {
    document.body.innerHTML = '<a href="#"><b>Next</b></a><a href="#" class="n">x</a><a href="#" class="n">y</a>';
    expect(clickableTarget(document.querySelector('b')!).tagName).toBe('A');
    expect(countMatches(document, 'a.n')).toBe(2);
    expect(countMatches(document, '::bad')).toBe(0);
  });
});
