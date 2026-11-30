// Local test website for Website Data Scout (blueprint §17).
// Run: npm run test-site  →  http://localhost:4400
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const PRODUCTS = Array.from({ length: 45 }, (_, i) => {
  const n = i + 1;
  return {
    id: 100 + n,
    sku: String(n).padStart(5, '0'),
    name: `Product ${String.fromCharCode(65 + (i % 26))}${n > 26 ? n : ''}`,
    price: Math.round((9.95 + n * 3.5) * 100) / 100,
    priceText: `$${(1000 + n * 12.5).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    stock: `${(n * 7) % 40} units`,
    rating: String(((n % 5) + 0.8).toFixed(1)),
    discount: `${(n * 5) % 50}%`,
    category: ['books', 'games', 'garden'][i % 3],
    url: `/products/${100 + n}`,
  };
});

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};
const html = (res, body) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Data Scout test site</title>
<style>body{font:15px system-ui;margin:24px;max-width:900px} .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.product-card{border:1px solid #ddd;border-radius:8px;padding:12px} .product-card img{width:100%;height:80px;object-fit:cover;background:#eee}
table{border-collapse:collapse} td,th{border:1px solid #ccc;padding:4px 8px} nav a{margin-right:8px}</style></head><body>${body}</body></html>`);
};
const escapeXml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
const card = (p) => `<article class="product-card"><img src="/img/${p.id}.png" alt="${p.name} photo"><h3 class="product-title"><a href="${p.url}">${p.name}</a></h3>
<span class="product-price">${p.priceText}</span> <span class="stock">${p.stock}</span><p class="rating">Rating ${p.rating}</p></article>`;

let limitedCounter = 0;

export function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const q = url.searchParams;
  const path = url.pathname;

  // 1. JSON API with page-number pagination
  if (path === '/api/products') {
    const page = Math.max(1, Number(q.get('page') ?? 1));
    const limit = Math.min(50, Number(q.get('limit') ?? 10));
    const results = PRODUCTS.slice((page - 1) * limit, page * limit);
    return json(res, 200, { page, limit, total: PRODUCTS.length, totalPages: Math.ceil(PRODUCTS.length / limit), results });
  }
  // Path parameter: one product per request (/api/products/101)
  const detail = path.match(/^\/api\/products\/(\d+)$/);
  if (detail) {
    const product = PRODUCTS.find((p) => p.id === Number(detail[1]));
    return product ? json(res, 200, product) : json(res, 404, { error: 'No such product' });
  }
  // Comma-delimited list parameter (/api/products/batch?ids=101,102,103)
  if (path === '/api/products/batch') {
    const ids = (q.get('ids') ?? '').split(',').filter(Boolean).map(Number);
    if (ids.length > 10) return json(res, 400, { error: 'At most 10 ids per request' });
    return json(res, 200, { products: PRODUCTS.filter((p) => ids.includes(p.id)) });
  }
  // Slug path parameter (/api/categories/books)
  const category = path.match(/^\/api\/categories\/([a-z-]+)$/);
  if (category) {
    const items = PRODUCTS.filter((p) => p.category === category[1]);
    return items.length ? json(res, 200, { category: category[1], items }) : json(res, 404, { error: 'No such category' });
  }
  // 2. Offset-based API
  if (path === '/api/items') {
    const offset = Number(q.get('offset') ?? 0);
    const limit = Number(q.get('limit') ?? 20);
    return json(res, 200, { total: PRODUCTS.length, items: PRODUCTS.slice(offset, offset + limit) });
  }
  // 3. Cursor-based API
  if (path === '/api/feed') {
    const start = q.get('cursor') ? Number(Buffer.from(q.get('cursor'), 'base64url').toString().split(':')[1]) : 0;
    const size = 10;
    const data = PRODUCTS.slice(start, start + size);
    const next = start + size < PRODUCTS.length ? Buffer.from(`pos:${start + size}`).toString('base64url') : null;
    return json(res, 200, { data, next_cursor: next, has_more: next !== null });
  }
  // 4. XML endpoint
  if (path === '/api/products.xml') {
    const page = Math.max(1, Number(q.get('page') ?? 1));
    const items = PRODUCTS.slice((page - 1) * 10, page * 10);
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(
      `<?xml version="1.0" encoding="UTF-8"?><products page="${page}">${items
        .map((p) => `<product sku="${p.sku}"><id>${p.id}</id><name>${escapeXml(p.name)}</name><price>${p.price}</price><category>${p.category}</category></product>`)
        .join('')}</products>`,
    );
  }
  // 8. Nested JSON records + 9. mixed numeric and string values
  if (path === '/api/nested') {
    return json(res, 200, {
      meta: { generated: '2026-11-03T00:00:00Z', count: 6 },
      data: { catalog: { sections: [{ title: 'Featured', products: PRODUCTS.slice(0, 6).map((p) => ({ id: p.id, details: { name: p.name, pricing: { amount: p.priceText, discount: p.discount } }, stock: p.stock, sku: p.sku })) }] } },
    });
  }
  // GraphQL (read-only query and a mutation that must never be replayed)
  if (path === '/api/graphql' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {
        return json(res, 400, { errors: [{ message: 'Bad JSON' }] });
      }
      if (/^\s*mutation/.test(parsed.query ?? '')) return json(res, 200, { data: { ok: true } });
      const after = parsed.variables?.after ? Number(Buffer.from(parsed.variables.after, 'base64url').toString()) : 0;
      const first = parsed.variables?.first ?? 10;
      const slice = PRODUCTS.slice(after, after + first);
      const end = after + slice.length;
      json(res, 200, {
        data: {
          products: {
            edges: slice.map((p) => ({ cursor: Buffer.from(String(p.id)).toString('base64url'), node: { id: p.id, name: p.name, price: p.price } })),
            pageInfo: { hasNextPage: end < PRODUCTS.length, endCursor: Buffer.from(String(end)).toString('base64url') },
          },
        },
      });
    });
    return;
  }
  // 10. Error responses and rate limits
  if (path === '/api/limited') {
    limitedCounter++;
    if (limitedCounter % 2 === 1) return json(res, 429, { error: 'Too many requests' }, { 'retry-after': '1' });
    const page = Number(q.get('page') ?? 1);
    return json(res, 200, { results: PRODUCTS.slice((page - 1) * 10, page * 10) });
  }
  if (path === '/api/error') return json(res, 500, { error: 'Internal error' });
  if (path === '/api/private') return json(res, 401, { error: 'Sign in required' });
  if (path === '/api/forbidden') return json(res, 403, { error: 'Forbidden' });
  if (path === '/api/invalid-json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"results": [ {"id": 1,');
  }
  if (path === '/api/empty') return json(res, 200, { results: [] });
  if (path === '/api/track') return json(res, 204, {});

  if (path.startsWith('/img/')) {
    res.writeHead(200, { 'content-type': 'image/svg+xml' });
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#cbd5e1"/></svg>');
  }

  // 5. HTML table
  if (path === '/table.html') {
    return html(
      res,
      `<h1>Price list</h1><table id="price-list"><caption>Product prices</caption><thead><tr><th>SKU</th><th>Name</th><th>Price</th><th>Stock</th></tr></thead><tbody>${PRODUCTS.slice(0, 20)
        .map((p) => `<tr><td>${p.sku}</td><td>${p.name}</td><td>${p.priceText}</td><td>${p.stock}</td></tr>`)
        .join('')}</tbody></table>`,
    );
  }
  // 6. HTML repeating-card listing with server-side pagination
  if (path === '/cards.html') {
    const page = Math.max(1, Number(q.get('page') ?? 1));
    const items = PRODUCTS.slice((page - 1) * 12, page * 12);
    const last = page * 12 >= PRODUCTS.length;
    return html(
      res,
      `<h1>Catalogue — page ${page}</h1><div class="grid">${items.map(card).join('')}</div>
<nav class="pagination">${page > 1 ? `<a href="?page=${page - 1}" rel="prev">Previous</a>` : ''}${last ? '<span class="next disabled">Next</span>' : `<a class="next" href="?page=${page + 1}" rel="next">Next</a>`}</nav>`,
    );
  }
  // 7. Dynamically loaded content (fetch + "load more"), generating discoverable API traffic
  if (path === '/dynamic.html') {
    return html(
      res,
      `<h1>Dynamic catalogue</h1><div id="list" class="grid"></div><p><button id="more">Load more</button></p>
<script>
let page = 0;
async function load() {
  page++;
  const res = await fetch('/api/products?page=' + page + '&limit=10');
  const data = await res.json();
  for (const p of data.results) {
    const el = document.createElement('article');
    el.className = 'product-card';
    el.innerHTML = '<h3 class="product-title"></h3><span class="product-price"></span>';
    el.querySelector('h3').textContent = p.name;
    el.querySelector('span').textContent = p.priceText;
    document.getElementById('list').appendChild(el);
  }
  if (page >= data.totalPages) document.getElementById('more').disabled = true;
  fetch('/api/track?event=view&session_token=abc123');
}
document.getElementById('more').onclick = load;
load();
fetch('/api/items?offset=0&limit=20');
fetch('/api/feed');
fetch('/api/products.xml?page=1');
fetch('/api/nested');
fetch('/api/products/101');
fetch('/api/products/batch?ids=101,102,103');
fetch('/api/categories/books');
fetch('/api/categories/garden');
fetch('/api/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operationName: 'Products', query: 'query Products($first: Int, $after: String) { products(first: $first, after: $after) { edges { node { id name price } } pageInfo { hasNextPage endCursor } } }', variables: { first: 10, after: null } }) });
</script>`,
    );
  }
  // Infinite scroll page
  if (path === '/scroll.html') {
    return html(
      res,
      `<h1>Infinite scroll</h1><div id="list" class="grid"></div><div id="sentinel" style="height:40px"></div>
<script>
let offset = 0;
async function more() {
  if (offset >= 45) return;
  const data = await (await fetch('/api/items?offset=' + offset + '&limit=15')).json();
  offset += 15;
  for (const p of data.items) {
    const el = document.createElement('article');
    el.className = 'product-card';
    el.innerHTML = '<h3 class="product-title"></h3><span class="product-price"></span>';
    el.querySelector('h3').textContent = p.name;
    el.querySelector('span').textContent = p.priceText;
    document.getElementById('list').appendChild(el);
  }
}
new IntersectionObserver((e) => e[0].isIntersecting && more()).observe(document.getElementById('sentinel'));
</script>`,
    );
  }
  if (path === '/' || path === '/index.html') {
    return html(
      res,
      `<h1>Website Data Scout — test site</h1>
<nav><a href="/dynamic.html">Dynamic (API traffic)</a><a href="/cards.html">Cards</a><a href="/table.html">Table</a><a href="/scroll.html">Infinite scroll</a></nav>
<h2>API endpoints</h2><ul>
<li><a href="/api/products?page=1">/api/products?page=1</a> — page numbers</li>
<li><a href="/api/items?offset=0&limit=20">/api/items?offset=0&amp;limit=20</a> — offset</li>
<li><a href="/api/feed">/api/feed</a> — cursor</li>
<li><a href="/api/products.xml?page=1">/api/products.xml</a> — XML</li>
<li><a href="/api/nested">/api/nested</a> — nested, mixed values</li>
<li><a href="/api/products/101">/api/products/101</a> — ID in the path</li>
<li><a href="/api/products/batch?ids=101,102,103">/api/products/batch?ids=101,102,103</a> — comma-separated list</li>
<li><a href="/api/categories/books">/api/categories/books</a> — slug in the path</li>
<li>/api/graphql (POST) — GraphQL with cursor pageInfo</li>
<li><a href="/api/limited?page=1">/api/limited</a> — 429 every other request</li>
<li><a href="/api/error">/api/error</a> (500), <a href="/api/private">/api/private</a> (401), <a href="/api/forbidden">/api/forbidden</a> (403), <a href="/api/invalid-json">/api/invalid-json</a></li>
</ul>`,
    );
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
}

export function startServer(port = 4400) {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 4400);
  startServer(port).then(() => console.log(`Test site running at http://localhost:${port}`));
}
