# Website Data Scout

A Chrome extension for collecting structured data from websites — by finding the APIs a site already uses, or by pointing and clicking on the page — and exporting it as clean JSON, CSV, NDJSON or Excel.

**Only run on authorized websites**

Everything runs locally in your browser. No account, no server, no telemetry.

- **API scraping** — record the requests a site makes while you browse, pick the one carrying your data, and replay it across pages (page numbers, offsets, cursors, or your own list of IDs).
- **Visual scraping** — click one item on the page; similar items are found automatically. Works with tables, "next" buttons, infinite scroll, URL parameters, or a list of URLs.
- **Clean output** — numbers, prices and percentages are normalised, IDs keep their leading zeros, duplicates are removed, and you can rename, transform and filter fields.
- **Scheduled runs** with change detection, **templates**, a **list → detail wizard**, and **Python script export** of any setup.

> Only collect data you are allowed to. Website Data Scout sends requests one at a time with a delay, never bypasses logins, CAPTCHAs or rate limits, and removes cookies and tokens from everything it records.

## Install

### From source

```bash
git clone https://github.com/jayacee/WebsiteDataScout/
cd website-data-scout
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the **`dist`** folder — not the repository folder.
3. Pin **Website Data Scout** in the toolbar.

Requires Chrome 116 or later and Node.js 20 or later to build.

### From a release

Download `website-data-scout-<version>.zip` from the Releases page, unzip it, and load the folder with **Load unpacked** as above.

## Using it

Open a website, click the toolbar icon → **Open Website Data Scout**. The side panel walks you through four steps; the buttons at the top switch between the two methods at any time.

| Step | API scraping | Visual scraping |
|---|---|---|
| **1 Find data** | **Start recording**, use the site (or **Reload website**), choose the request with your data | **Pick on page** and click one item, or **Find tables** |
| **2 Fields** | Choose the list of records in the response and the fields to keep | Adjust the fields of each item |
| **3 Set up & run** | Pagination, limits, then **Test** or **Run** | Page navigation, limits, then **Test** or **Run** |
| **4 Results** | Check records, **Download** as JSON, CSV, NDJSON or Excel | Same |

More options on step 3: transformations and filters, schedules, saved templates, and **Python script** export.

### API discovery without DevTools

Recording works inside the page: a small script observes the site's `fetch` and `XMLHttpRequest` calls, but only in a tab you are recording — elsewhere it stays idle. Requests made before you started are missed, so use **Reload website**. Requests made by web workers or service workers are only visible in the optional DevTools mode (F12 → **Data Scout** panel).

### Scheduled scraping

Step 3 → **Schedule** re-runs an extraction every 15 minutes to every week and reports what changed. Schedules keep running in the background — also after Chrome restarts — until you pause or delete them. While one is on:

- the toolbar icon shows **ON** (or **RUN** during a run, or the number of new changes);
- a bar at the top of the side panel and popup shows it, with **Stop all**;
- page-scraping runs open their page in a background tab grouped as **“Data Scout · scheduled run”**, closed when the run ends;
- runs missed while Chrome was closed are skipped, so starting Chrome doesn't trigger them.

All schedules are listed on the **Home** screen, where each can be paused, run now or deleted.

### Python export

Any setup can be exported as a stand-alone Python script. API scrapers use only the standard library; page scrapers need `pip install beautifulsoup4`. Scripts never contain cookies or tokens.

## Privacy

Captured requests, records and settings are stored only in this browser (IndexedDB and `chrome.storage`). Nothing is sent anywhere. Host access is requested per website, only when you click a button that needs it. See [PRIVACY.md](PRIVACY.md) for details and the reason for each permission.

## Development

| Command | Purpose |
|---|---|
| `npm run build` | Typecheck, then build the pages, service worker and page scripts into `dist/` |
| `npm run build:fast` | Build without the typecheck |
| `npm run watch` | Rebuild the extension pages on change |
| `npm test` | Unit and integration tests (Vitest + jsdom) |
| `npm run typecheck` | TypeScript only |
| `npm run test-site` | Local test website on http://localhost:4400 |
| `npm run package` | Zip `dist/` into `website-data-scout-<version>.zip` |

The integration tests start the test site and run generated Python scripts against it. Set `PYTHON=` to choose the interpreter; the page-scraping case runs only when `beautifulsoup4` is installed.

The test site covers page, offset and cursor APIs, IDs in the path, comma-separated ID lists, slugs, XML, GraphQL, nested and mixed values, an HTML table, card listings with a next link, dynamic loading, infinite scroll, error responses and rate limiting. Open `/dynamic.html` to generate API traffic.

### Project layout

| Area | Files | Notes |
|---|---|---|
| In-page capture | `src/content/network-hook*.ts`, `src/content/capture-relay.ts`, `src/capture/`, `src/background/capture-router.ts` | MAIN-world hook (idle unless the tab records) → isolated relay (shape check, rate limit) → service worker (validated) → offscreen document (analysis, IndexedDB) |
| DevTools capture | `src/devtools/` | Optional; uses the DevTools Network API |
| Discovery | `src/discovery/` | Redaction, filtering, grouping, path and list parameters, pagination inference |
| Parsers | `src/parsers/` | JSON, XML (no DTD entities), HTML tables, CSV |
| Data | `src/data/` | Number parsing, field detection, normalisation, transforms, dedupe, validation (zod) |
| Scraper | `src/scraper/` | Sequential, rate-limited engine with retries; pagination; page-scraping runner |
| Background | `src/background/` | Message router, job manager, scheduler, offscreen client |
| Scheduling | `src/scheduling/` | Schedules, change detection, badge status |
| Page scripts | `src/content/` | Element picker, selector generation, extraction |
| Export | `src/export/` | JSON envelope, CSV / NDJSON / XLSX, Python generator |
| UI | `src/sidepanel/`, `src/popup/`, `src/devtools/panel.tsx` | React; the side panel and DevTools panel share `App` |

Scripts injected into pages are built as separate single-file bundles by `scripts/build-content.mjs`, because injected scripts can't be ES modules.

### Safety rules in the code

- Only `GET` requests and recognised read-only GraphQL queries are replayed; `PUT`, `PATCH`, `DELETE`, other `POST`s and GraphQL mutations are refused.
- Cookies, authorization headers and other sensitive values are never stored; sensitive query and body values are redacted.
- Requests are sequential with a configurable delay, bounded by request and record limits, and stop on repeated pages or cursors.
- Job progress is saved after every request, so an interrupted run can be resumed.

## Contributing

Please create a new fork for contributions, since this repository is not actively being maintained.

## License

[MIT](LICENSE)
