# Product Blueprint: Website Data Scout
## A Chrome Extension for API Discovery, Web Scraping and JSON Export

**Document type:** Product requirements and technical implementation specification  
**Target platform:** Google Chrome  
**Extension standard:** Manifest V3  
**Primary users:** Researchers, analysts, developers and people who need to collect structured information from websites  
**Implementation approach:** Modular architecture, designed for development by AI coding agents

---

# 1. Product Overview

## 1.1 Product vision

Build a Chrome extension that makes it easy for users to discover, inspect, extract, organise and export structured data from websites.

The extension should make it possible for a non-technical user to:

1. Open a website.
2. Discover the API endpoints and network requests being used by that website.
3. Identify the useful data contained in those requests and responses.
4. Understand the returned data format, such as JSON, XML, HTML or CSV.
5. Identify numerical fields, pagination parameters, increments and other variables.
6. Select which information they want to collect.
7. Configure how much data to extract.
8. Run the extraction.
9. Preview and validate the collected records.
10. Export the results into a downloadable JSON file.

The product should also support traditional website scraping by selecting page elements where API-based extraction is unavailable or unsuitable.

## 1.2 Core product principle

The extension should provide two complementary scraping methods.

| Method | Purpose |
|---|---|
| API Discovery and Extraction | Discover website API calls, inspect endpoints, identify response formats and collect structured data. |
| Visual Page Scraping | Select visible website elements, tables, lists and repeating page structures to extract data directly from the DOM. |

The user should be able to switch between these approaches without losing their existing extraction configuration.

## 1.3 Product objectives

**Primary objectives**

- Make API endpoint discovery accessible to non-developers.
- Automatically identify likely data-bearing requests.
- Detect pagination and numeric increments.
- Recognise JSON, XML and other common response formats.
- Support configurable extraction rules.
- Provide a clear preview of collected data.
- Export clean, valid JSON.
- Allow reusable extraction configurations for recurring tasks.

**Secondary objectives**

- Allow users to save and reuse scraping templates.
- Identify possible duplicate records.
- Track extraction progress and errors.
- Compare multiple pages or API responses.
- Provide useful hints about website data structures.

---

# 2. Scope and Operating Boundaries

The extension is intended for websites and data that the user is authorised to access.

It should observe ordinary browser activity and extract publicly available or legitimately accessible information. It must not bypass authentication, paywalls, CAPTCHA systems, access controls or other website restrictions.

It should support configurable rate limits and respect website terms, applicable crawling policies and reasonable server load.

The extension must not automatically transmit collected information to external services. Local processing and local export should be the default.

---

# 3. User Experience and Interface Design

## 3.1 Main interface

The extension should have a clean, modern interface with five main sections.

### A. Dashboard

Purpose: Provide an overview of the current scraping session.

Display:

- Current website and domain.
- Current scraping mode.
- Capture status.
- Number of API endpoints discovered.
- Number of records collected.
- Number of pages or requests processed.
- Export status.
- Recent scraping sessions.

Primary buttons:

- Start Discovery
- Start Page Scraping
- View Endpoints
- View Extracted Data
- Export JSON

### B. API Discovery

Purpose: Show network requests and identify promising data sources.

Display an endpoint table containing:

| Field | Description |
|---|---|
| Endpoint | Full or normalised request URL |
| Method | GET, POST, etc. |
| Status | HTTP response status |
| Type | Fetch, XHR, GraphQL or other |
| Content type | JSON, XML, HTML, etc. |
| Response size | Approximate response size |
| Data detected | Whether useful structured data was found |
| Pagination | Whether pagination was identified |
| Selected | Whether the user has selected this endpoint |

Include controls to:

- Search endpoints.
- Filter by request type.
- Filter by status.
- Filter by response format.
- Sort by response size.
- View request details.
- View response details.
- Add an endpoint to an extraction project.

### C. Data Explorer

Purpose: Allow users to inspect the response structure.

For JSON:

- Display an expandable object tree.
- Identify arrays and nested objects.
- Show field names and example values.
- Identify possible record collections.
- Allow users to select individual fields.

For XML:

- Display an expandable XML tree.
- Identify repeating elements.
- Show attributes and text nodes.
- Provide a preview of the converted JSON structure.

For HTML:

- Display a DOM structure.
- Allow users to select elements visually.
- Detect tables, lists and repeated cards.

Provide a record preview showing how the final data will look.

### D. Scraper Configuration

Purpose: Configure what information should be extracted and how.

Options should include:

- Selected endpoint or DOM source.
- Selected fields.
- Pagination method.
- Start page or starting offset.
- Ending page or maximum offset.
- Numeric step/increment.
- Maximum number of requests.
- Maximum number of records.
- Request delay.
- Duplicate handling.
- Output field names.
- Data type conversion.

### E. Results and Export

Purpose: Present the extracted information.

Include:

- Searchable data table.
- Total record count.
- Number of successful requests.
- Failed request count.
- Duplicate count.
- Data validation warnings.
- JSON preview.
- Export JSON button.

Allow the user to export all records or a selected subset.

---

# 4. Technical Architecture

## 4.1 Recommended architecture

Use a Chrome Manifest V3 extension with a modular TypeScript architecture.

The proposed components are:

| Component | Responsibility |
|---|---|
| Extension Popup | Quick access and session controls |
| Side Panel | Main user interface and configuration |
| DevTools Panel | Network request and API discovery |
| Background Service Worker | Session coordination and job management |
| Content Script | DOM inspection and visual element selection |
| API Discovery Engine | Endpoint identification and grouping |
| Response Parser | JSON, XML, HTML and CSV parsing |
| Pagination Engine | Numeric increments and cursor handling |
| Scraping Engine | Executes configured extraction jobs |
| Data Normalisation Engine | Cleans and structures extracted records |
| Export Engine | Creates valid downloadable JSON files |
| Storage Layer | Stores settings, templates and extraction state |

### Important architectural decision

Use the Chrome DevTools Network API as the primary source for network inspection.

The DevTools API provides network request information in HAR format. Response content can be retrieved through each request's `getContent()` method. Note that opening DevTools after a page has already loaded can result in missing requests, so the interface should offer a page reload when necessary.

Reference: https://developer.chrome.com/docs/extensions/reference/api/devtools/network

## 4.2 Technology stack

Recommended:

| Technology | Usage |
|---|---|
| TypeScript | Main application language |
| React | User interface |
| Vite | Build tooling |
| Chrome Extension APIs | Browser integration |
| IndexedDB | Larger extraction datasets |
| chrome.storage | Extension settings and configuration |
| DOMParser | XML and HTML parsing |
| Zod | Runtime data validation |
| CSS Modules or Tailwind | Interface styling |
| Vitest | Unit testing |
| Playwright | Automated browser testing where suitable |

Avoid introducing unnecessary dependencies. Keep the parsing and scraping engines independent of the interface framework.

## 4.3 Suggested project directory

```text
website-data-scout/
│
├── manifest.json
├── package.json
├── tsconfig.json
│
├── src/
│   ├── background/
│   │   ├── service-worker.ts
│   │   ├── job-manager.ts
│   │   └── message-router.ts
│   │
│   ├── popup/
│   │   ├── Popup.tsx
│   │   └── popup.html
│   │
│   ├── sidepanel/
│   │   ├── App.tsx
│   │   ├── Dashboard.tsx
│   │   ├── Endpoints.tsx
│   │   ├── DataExplorer.tsx
│   │   ├── ScraperConfig.tsx
│   │   └── Results.tsx
│   │
│   ├── devtools/
│   │   ├── devtools.html
│   │   ├── devtools.ts
│   │   └── network-monitor.ts
│   │
│   ├── content/
│   │   ├── content-script.ts
│   │   ├── element-picker.ts
│   │   └── dom-extractor.ts
│   │
│   ├── discovery/
│   │   ├── endpoint-detector.ts
│   │   ├── endpoint-grouper.ts
│   │   ├── response-inspector.ts
│   │   └── pagination-detector.ts
│   │
│   ├── parsers/
│   │   ├── json-parser.ts
│   │   ├── xml-parser.ts
│   │   ├── html-parser.ts
│   │   ├── csv-parser.ts
│   │   └── format-detector.ts
│   │
│   ├── scraper/
│   │   ├── scraper-engine.ts
│   │   ├── api-client.ts
│   │   ├── dom-scraper.ts
│   │   ├── pagination-engine.ts
│   │   └── rate-limiter.ts
│   │
│   ├── data/
│   │   ├── normaliser.ts
│   │   ├── field-detector.ts
│   │   ├── numeric-parser.ts
│   │   ├── deduplicator.ts
│   │   └── validators.ts
│   │
│   ├── export/
│   │   ├── json-exporter.ts
│   │   └── export-schema.ts
│   │
│   ├── storage/
│   │   ├── database.ts
│   │   ├── settings.ts
│   │   └── templates.ts
│   │
│   └── types/
│       ├── endpoint.ts
│       ├── scrape-job.ts
│       └── record.ts
│
└── tests/
    ├── unit/
    ├── integration/
    └── fixtures/
```

---

# 5. Chrome Extension Configuration

## 5.1 Manifest V3

Use Manifest V3 rather than the deprecated Manifest V2 architecture.

Suggested initial manifest:

```json
{
  "manifest_version": 3,
  "name": "Website Data Scout",
  "version": "0.1.0",
  "description": "Discover website APIs, extract structured data and export JSON.",
  "permissions": [
    "activeTab",
    "scripting",
    "storage",
    "sidePanel"
  ],
  "optional_host_permissions": [
    "https://*/*",
    "http://*/*"
  ],
  "background": {
    "service_worker": "background/service-worker.js",
    "type": "module"
  },
  "action": {
    "default_popup": "popup/popup.html"
  },
  "side_panel": {
    "default_path": "sidepanel/index.html"
  },
  "devtools_page": "devtools/devtools.html"
}
```

The optional host permissions should be requested only when the user chooses a feature requiring direct access to the selected website's host.

Avoid requesting unrestricted website access during installation.

For DOM extraction, use `activeTab` and `scripting` to inject functionality following a user action.

Chrome documentation: https://developer.chrome.com/docs/extensions/reference/api/scripting

## 5.2 Important Manifest V3 considerations

The background service worker can be terminated when idle. Consequently:

- Do not store active job state only in global variables.
- Persist important job progress.
- Make extraction jobs resumable.
- Handle interrupted network requests.
- Keep communication between the panel and service worker explicit.

Chrome documentation: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle/

---

# 6. API Endpoint Discovery

This is one of the most important features.

## 6.1 Discovery workflow

When the user enables API Discovery:

1. Monitor network requests generated by the selected website.
2. Capture request metadata.
3. Identify Fetch and XHR requests.
4. Inspect response status and content type.
5. Obtain response content where available.
6. Identify potentially useful structured responses.
7. Group similar endpoints.
8. Identify parameter patterns.
9. Present likely data endpoints to the user.

The capture should only run following explicit user action.

Use the DevTools API:

- `chrome.devtools.network.onRequestFinished`
- `chrome.devtools.network.getHAR()`
- `request.getContent()`

The endpoint detector should ignore or deprioritise obvious static resources such as images, fonts, stylesheets and analytics requests.

## 6.2 Request information to capture

For each request, capture:

| Property | Example |
|---|---|
| URL | `https://example.com/api/products` |
| Method | GET |
| Status | 200 |
| Resource type | XMLHttpRequest |
| Content type | application/json |
| Query parameters | category=books |
| Request body | Sanitised request payload |
| Response size | 24 KB |
| Response structure | JSON array |
| Response preview | First few records |
| Timestamp | ISO 8601 timestamp |
| Duration | Request duration |

Sensitive values must be redacted from captured and exported metadata.

This includes:

- Cookies.
- Authorization headers.
- Bearer tokens.
- Session identifiers.
- API keys.
- CSRF tokens.
- Other authentication secrets.

## 6.3 Endpoint grouping

The extension should recognise when multiple requests share the same endpoint but use different parameters.

For example:

```text
/api/products?page=1
/api/products?page=2
/api/products?page=3
/api/products?page=4
```

These should be grouped as one endpoint:

```text
/api/products?page={page}
```

Similarly:

```text
/api/products?offset=0&limit=20
/api/products?offset=20&limit=20
/api/products?offset=40&limit=20
```

Should be grouped as:

```text
/api/products?offset={offset}&limit={limit}
```

Display the inferred parameter alongside the endpoint.

Do not assume that every similar URL is safe to treat as the same operation. Preserve the HTTP method and request-body structure when grouping.

## 6.4 Endpoint discovery confidence

Assign a confidence score based on evidence.

Example:

| Evidence | Confidence |
|---|---|
| JSON response containing an array of records | High |
| JSON response containing structured objects | High |
| XML response containing repeating elements | High |
| HTML response containing structured result cards | Medium |
| Request containing pagination parameters | High |
| Request returning tracking or analytics data | Low |

This score should help users prioritise candidates, not automatically decide whether a request should be replayed.

---

# 7. Response Format Detection

The extension must identify the format returned by each endpoint.

## 7.1 Supported formats

| Format | Detection | Parsing method |
|---|---|---|
| JSON | Content-Type or valid JSON syntax | JSON.parse |
| JSON-LD | application/ld+json | JSON.parse |
| XML | XML content type or XML document structure | DOMParser |
| HTML | text/html | DOMParser |
| CSV | text/csv | CSV parser |
| Plain text | text/plain | Text processing |
| GraphQL JSON | GraphQL response format or JSON body | JSON parser |

The detector should use both HTTP content-type headers and response-body inspection. Some websites return incorrectly labelled responses.

## 7.2 JSON support

The parser should recognise:

- Root-level arrays.
- Nested arrays.
- Nested objects.
- Arrays of objects.
- Metadata objects.
- Pagination metadata.
- Total-record counters.
- Next-page references.

Example API response:

```json
{
  "page": 1,
  "total": 120,
  "results": [
    {
      "id": 101,
      "name": "Product A",
      "price": 49.95,
      "stock": 25
    },
    {
      "id": 102,
      "name": "Product B",
      "price": 79.95,
      "stock": 12
    }
  ]
}
```

The application should suggest that `results` is the primary record collection.

Allow the user to select a nested array manually when automatic detection is uncertain.

## 7.3 XML support

Example response:

```xml
<products>
  <product>
    <id>101</id>
    <name>Product A</name>
    <price>49.95</price>
  </product>
  <product>
    <id>102</id>
    <name>Product B</name>
    <price>79.95</price>
  </product>
</products>
```

Convert the XML into a consistent JavaScript object structure.

The conversion should:

- Preserve repeating elements as arrays.
- Preserve XML attributes where useful.
- Preserve text values.
- Handle nested elements.
- Detect parsing errors.
- Avoid processing external entities or resolving external resources.

Example normalised output:

```json
{
  "products": [
    {
      "id": "101",
      "name": "Product A",
      "price": 49.95
    },
    {
      "id": "102",
      "name": "Product B",
      "price": 79.95
    }
  ]
}
```

---

# 8. Numeric Values and Incremental Detection

This is a key differentiating feature and deserves its own dedicated engine.

The extension should detect two types of numeric information:

1. Numeric fields contained in extracted records.
2. Numeric URL parameters and request variables used to retrieve additional records.

## 8.1 Numeric field detection

Automatically identify likely numeric data fields.

Examples:

- Price
- Quantity
- Stock
- Rating
- Total
- Count
- Percentage
- Weight
- Dimensions
- Page number
- Date components
- Measurements

For each field, store:

- Original value.
- Normalised numeric value, where appropriate.
- Suspected data type.
- Unit or currency, when detectable.
- Confidence score.

Example:

| Original value | Normalised value | Suggested type |
|---|---:|---|
| `$1,299.00` | 1299.00 | Currency |
| `25 units` | 25 | Quantity |
| `4.8` | 4.8 | Decimal |
| `85%` | 85 | Percentage |
| `00125` | Preserve as string by default | Identifier |

Important: Never automatically convert identifiers, postcodes, SKU values or other digit strings into numbers where leading zeros matter.

## 8.2 Numeric parameter detection

Identify common pagination and incremental parameters:

```text
page
offset
limit
start
end
from
to
skip
count
cursor
pageSize
pageToken
```

Not all these parameters are numeric. Cursors and tokens should be treated as opaque values unless their behaviour has been demonstrated.

## 8.3 Automatic increment detection

When repeated requests are observed, compare their parameters.

Example:

```text
Request 1: page=1
Request 2: page=2
Request 3: page=3
Request 4: page=4
```

Inference:

```json
{
  "parameter": "page",
  "type": "numeric",
  "start": 1,
  "increment": 1,
  "end": 4
}
```

Another example:

```text
Request 1: offset=0
Request 2: offset=20
Request 3: offset=40
Request 4: offset=60
```

Inference:

```json
{
  "parameter": "offset",
  "type": "numeric",
  "start": 0,
  "increment": 20,
  "end": 60
}
```

Only infer a sequence after observing enough consistent examples. Present inferred settings to the user for confirmation before using them in a multi-request extraction.

## 8.4 User-configurable incremental controls

Provide an interface that looks like:

**Pagination settings**

| Setting | Example |
|---|---:|
| Parameter | page |
| Start value | 1 |
| End value | 100 |
| Increment | 1 |
| Maximum requests | 100 |
| Maximum records | 2,000 |
| Delay between requests | 1 second |

The user should be able to edit all settings.

For offset-based pagination, the increment would normally equal the page size, but it must remain configurable.

## 8.5 Automatic pagination detection

Support three primary strategies:

**Numeric pagination**

```text
?page=1
?page=2
?page=3
```

**Offset pagination**

```text
?offset=0&limit=20
?offset=20&limit=20
?offset=40&limit=20
```

**Cursor pagination**

```json
{
  "nextCursor": "opaque-token-abc"
}
```

For cursor pagination, read the next cursor from the response and use it only in the configured next request.

Do not attempt to calculate or manufacture cursor values.

Also inspect common response properties:

- `next`
- `nextPage`
- `hasMore`
- `total`
- `count`
- `pageInfo`
- `endCursor`
- `hasNextPage`

The engine should stop when the configured maximum is reached, the server indicates no further results, or a repeated page/invalid cursor is detected.

---

# 9. API Extraction Engine

## 9.1 Core process

The extraction engine should:

1. Receive a selected endpoint.
2. Retrieve its captured request configuration.
3. Present the request method and parameters.
4. Validate that the operation is suitable for extraction.
5. Request any necessary host permission.
6. Apply user-approved pagination settings.
7. Execute requests sequentially by default.
8. Parse responses.
9. Extract selected fields.
10. Deduplicate records where configured.
11. Store results.
12. Report errors and progress.

The initial implementation should focus on read-only GET requests and explicitly recognised read-only GraphQL queries.

POST requests may be useful for GraphQL queries and other read operations. Do not automatically replay requests that appear to change website data. Reject DELETE, PUT and PATCH in the default scraping workflow, and do not replay GraphQL mutations.

Authenticated requests should only use an authorised current browser session. Do not extract, retain or export authentication credentials.

## 9.2 Request handling

Support:

- Query parameters.
- JSON request bodies.
- Form-encoded request bodies.
- Approved request headers.
- HTTP response status checking.
- Network failure handling.
- Timeouts.
- Retry logic for appropriate transient failures.
- Rate limiting.

Never blindly reuse all captured headers. Remove credentials and other sensitive values first.

Where a request depends on a website session or site-generated values, require explicit user action and use the site's normal access mechanisms. If the request cannot safely be replayed, offer manual browser-driven pagination instead.

## 9.3 Request rate management

Recommended initial defaults:

- One concurrent request.
- One-second delay between requests.
- Configurable maximum request count.
- Configurable maximum record count.
- A visible Pause button.
- A visible Stop button.

Respect HTTP 429 responses and `Retry-After` headers. Back off appropriately when a website signals that requests should slow down.

Do not implement concurrency to evade rate limits.

---

# 10. DOM-Based Scraping

Not every website exposes a useful API. This is why the extension should include a second extraction method.

## 10.1 Visual element selection

Create a point-and-click element picker.

When activated:

1. The user moves their cursor over the page.
2. The potential element is highlighted.
3. The user clicks the element.
4. The extension identifies the relevant DOM node.
5. It searches for repeated elements with a similar structure.
6. The user previews the proposed extraction.

## 10.2 Supported structures

- HTML tables.
- Repeating cards.
- Product listings.
- Search results.
- Directory listings.
- Article lists.
- Text blocks.
- Links.
- Images and their alternative text.
- Attribute values.

## 10.3 CSS selector extraction

Generate selectors and allow the user to customise them.

Example:

```json
{
  "source": "dom",
  "selector": ".product-card",
  "fields": {
    "name": ".product-title",
    "price": ".product-price",
    "url": "a@href",
    "image": "img@src"
  }
}
```

The DOM scraper should extract text and permitted attributes without executing website scripts.

## 10.4 Multi-page DOM scraping

Support:

- Pagination buttons.
- User-authorised next-page clicks.
- Infinite scrolling with bounded limits.
- Repeated selector patterns.
- Duplicate record detection.

Make the navigation strategy configurable. Do not assume a page has ended merely because a specific visual element disappears.

---

# 11. Data Normalisation

Before export, all extracted records should pass through a normalisation layer.

The layer should:

- Standardise property names.
- Trim unnecessary whitespace.
- Preserve meaningful original values.
- Normalise numeric fields.
- Preserve identifiers as strings where needed.
- Standardise dates where unambiguous.
- Handle null and missing values consistently.
- Remove duplicates according to the selected rule.
- Detect inconsistent record structures.
- Retain source information.

Users should be able to choose whether the export contains:

- All detected fields.
- Only manually selected fields.
- Only validated fields.

Provide the option to retain the original field name alongside a renamed export field.

---

# 12. JSON Export System

## 12.1 Primary requirement

JSON must be the primary export format.

The exported file should be valid JSON, formatted with readable indentation and saved locally.

Suggested filename:

```text
website-data-scout-example-com-2026-11-03.json
```

## 12.2 Recommended output structure

Use a metadata envelope by default.

Example:

```json
{
  "metadata": {
    "tool": "Website Data Scout",
    "version": "0.1.0",
    "sourceWebsite": "https://example.com",
    "extractionDate": "2026-11-03T00:30:00.000Z",
    "recordCount": 2,
    "sourceType": "API",
    "responseFormat": "JSON"
  },
  "configuration": {
    "endpoint": "/api/products",
    "method": "GET",
    "paginationType": "page",
    "parameter": "page",
    "start": 1,
    "increment": 1,
    "pagesFetched": 1
  },
  "schema": {
    "fields": [
      {
        "name": "id",
        "type": "string"
      },
      {
        "name": "name",
        "type": "string"
      },
      {
        "name": "price",
        "type": "number",
        "unit": "AUD"
      }
    ]
  },
  "records": [
    {
      "id": "101",
      "name": "Product A",
      "price": 49.95
    },
    {
      "id": "102",
      "name": "Product B",
      "price": 79.95
    }
  ],
  "warnings": []
}
```

All sensitive request headers, credentials and session values must be excluded.

## 12.3 Export options

Provide three options:

**Standard JSON**

Complete metadata envelope plus records.

**Records Only**

Export just the array of records.

**Selected Fields**

Export only the fields selected in the Data Explorer.

The JSON exporter should also support:

- Pretty-printing.
- Compact JSON.
- Optional preservation of raw values.
- Configurable output field names.
- Duplicate removal.
- Date and number formatting.

## 12.4 Download implementation

Use a Blob and downloadable object URL from the extension interface.

This should avoid requiring the Chrome Downloads permission for a basic export workflow.

Use the Downloads API only if later functionality requires download management or programmatic tracking of downloads.

---

# 13. Data Storage and Job Management

## 13.1 Storage strategy

Use three storage approaches.

| Storage | Intended use |
|---|---|
| chrome.storage.sync | Small user preferences that should sync |
| chrome.storage.local | Extension settings, saved configurations and lightweight session metadata |
| IndexedDB | Extraction records, larger response data and job history |

Chrome's local extension storage has a default 10 MB limit. Larger datasets should be managed in IndexedDB rather than forcing all extracted records into `chrome.storage.local`.

Reference: https://developer.chrome.com/docs/extensions/reference/api/storage

## 13.2 Scraping job structure

Each job should have:

```json
{
  "jobId": "job-001",
  "status": "running",
  "source": "https://example.com",
  "mode": "api",
  "endpointId": "endpoint-001",
  "recordsCollected": 120,
  "requestsCompleted": 6,
  "requestsFailed": 0,
  "createdAt": "2026-11-03T00:00:00.000Z",
  "updatedAt": "2026-11-03T00:05:00.000Z"
}
```

Supported states:

- Pending
- Discovering
- Ready
- Running
- Paused
- Completed
- Failed
- Cancelled

The user should be able to resume a safely resumable job after interruption.

---

# 14. User Workflow

The complete process should be straightforward.

## Workflow A: API-based scraping

**Step 1 — Open website**

The user visits the target website and opens the extension.

**Step 2 — Start API Discovery**

The extension opens the discovery interface and begins observing eligible requests.

Offer the user a Reload Website button to capture initial requests.

**Step 3 — Inspect results**

The extension displays discovered endpoints, formats and response previews.

**Step 4 — Select an endpoint**

The user selects an endpoint containing the desired records.

**Step 5 — Inspect the response**

Display the record structure and available fields.

**Step 6 — Configure pagination**

Automatically suggest pagination parameters or allow the user to configure them manually.

**Step 7 — Select fields**

The user chooses which data fields should be included.

**Step 8 — Test extraction**

Fetch a small sample within the configured request limits.

Display a preview.

**Step 9 — Run extraction**

The user starts the extraction job.

Show live progress.

**Step 10 — Export JSON**

The user downloads the final result.

## Workflow B: Visual scraping

**Step 1:** Open the website.

**Step 2:** Select Visual Scraping.

**Step 3:** Activate the element picker.

**Step 4:** Click the desired data element.

**Step 5:** Let the extension identify repeating elements.

**Step 6:** Configure the fields and pagination.

**Step 7:** Preview and validate the extracted records.

**Step 8:** Run and export JSON.

---

# 15. Security, Privacy and Compliance

Security must be considered from the initial architecture rather than added later.

## Requirements

- No automatic data transmission to an external server.
- No collection of browser history unrelated to the active job.
- No storage of authentication tokens or cookies.
- Redaction of sensitive request information.
- Minimal Chrome permissions.
- Explicit user consent before capture and extraction.
- Clear indication when capture is active.
- Safe parsing of untrusted HTML and XML.
- No execution of extracted scripts.
- No arbitrary remote JavaScript or remotely hosted executable code.
- No bypassing CAPTCHAs, authentication, access controls or rate limits.
- No default extraction of sensitive personal information.
- A way to delete stored scraping sessions and results.

The extension should clearly explain what data it captures and where the information is stored.

---

# 16. Error Handling

The extension must anticipate real-world website behaviour.

| Error | Required response |
|---|---|
| HTTP 403 | Stop or pause and explain access was denied |
| HTTP 401 | Explain authentication is required |
| HTTP 429 | Back off and respect Retry-After |
| HTTP 500 | Report server error; allow limited retry |
| Invalid JSON | Show parsing error and raw preview |
| Invalid XML | Show parser error |
| Empty response | Report no data found |
| Missing pagination parameter | Offer manual configuration |
| Repeated records | Apply configured deduplication |
| Expired cursor | Stop pagination and report the issue |
| Service worker termination | Recover job state from persistent storage |
| Insufficient permissions | Explain and request the specific permission when needed |

Avoid infinite retries or endless pagination loops.

---

# 17. Testing and Quality Assurance

Create a representative local test website that includes:

1. A JSON API with page-number pagination.
2. An offset-based API.
3. A cursor-based API.
4. An XML endpoint.
5. An HTML table.
6. An HTML repeating-card listing.
7. A page using dynamically loaded content.
8. An endpoint with nested JSON records.
9. A response with mixed numeric and string values.
10. Error responses and rate limits.

## Essential automated tests

### API discovery

- Identifies Fetch and XHR requests.
- Groups similar endpoints.
- Detects request methods.
- Correctly identifies content types.
- Filters irrelevant resources.

### Response parsing

- Correctly parses nested JSON.
- Handles repeating XML elements.
- Handles incorrectly labelled JSON where detectable.
- Preserves array structure.
- Reports invalid responses.

### Numeric detection

- Detects page increments.
- Detects offset increments.
- Preserves identifiers with leading zeros.
- Avoids converting opaque cursors into numbers.

### Extraction

- Retrieves the correct number of pages.
- Handles errors.
- Enforces maximum request limits.
- Correctly handles duplicate records.
- Preserves selected fields.

### Export

- Produces valid JSON.
- Includes the expected metadata.
- Produces a records-only array when requested.
- Handles special characters.
- Handles empty results.
- Excludes sensitive credentials.

---

# 18. Implementation Roadmap

The project should be delivered in clearly defined stages.

## Phase 1 — Extension Foundation

Build:

- Manifest V3 configuration.
- React and TypeScript application.
- Popup.
- Side panel.
- DevTools panel.
- Background service worker.
- Messaging architecture.
- Initial storage layer.

**Deliverable:** Working extension that loads in Chrome and displays its interface.

## Phase 2 — API Discovery

Build:

- DevTools network observer.
- Request metadata collector.
- Endpoint list.
- Request grouping.
- Response capture.
- Response format detection.
- Endpoint detail view.

**Deliverable:** User can browse a website and identify useful API endpoints and their response formats.

## Phase 3 — Data Explorer

Build:

- JSON tree viewer.
- XML tree viewer.
- HTML preview.
- Array detection.
- Field selection.
- Record previews.
- Data type detection.

**Deliverable:** User can inspect the structure of an API response and select the fields they want.

## Phase 4 — Pagination and Numeric Detection

Build:

- Numeric field detector.
- Page-number detector.
- Offset detector.
- Cursor pagination.
- Increment inference.
- Manual pagination settings.
- Pagination preview.

**Deliverable:** User can configure a multi-page extraction using either automatic suggestions or manual values.

## Phase 5 — Scraping Engine

Build:

- Request execution.
- Job manager.
- Rate limiter.
- Retry handling.
- Progress tracking.
- Pause/resume.
- Result storage.

**Deliverable:** User can execute a complete configured API extraction.

## Phase 6 — DOM Scraper

Build:

- Visual element picker.
- Repeating element detection.
- CSS selector generation.
- Table extraction.
- DOM field mapping.
- DOM pagination.

**Deliverable:** User can extract structured information from websites without a suitable API.

## Phase 7 — JSON Export

Build:

- Data normalisation.
- Schema generation.
- Duplicate detection.
- JSON formatting.
- File download.
- Export settings.

**Deliverable:** Complete scraping workflow from website to downloaded JSON file.

## Phase 8 — Polish and Release Preparation

Build:

- User onboarding.
- Permissions explanations.
- Better error messages.
- Saved templates.
- Extraction history.
- Automated regression tests.
- Chrome Web Store compliance checks.

**Deliverable:** Production-ready extension suitable for a controlled beta release.

---

# 19. Minimum Viable Product (MVP)

To avoid overengineering the initial implementation, prioritise these features.

| Feature | MVP priority |
|---|---|
| Manifest V3 extension | Essential |
| DevTools API discovery | Essential |
| Endpoint identification | Essential |
| JSON response parsing | Essential |
| XML response parsing | Essential |
| Endpoint response preview | Essential |
| JSON field selection | Essential |
| Numeric pagination | Essential |
| Offset pagination | Essential |
| User-configurable increments | Essential |
| Multi-request extraction | Essential |
| JSON export | Essential |
| Basic duplicate detection | Essential |
| Cursor pagination | Next priority |
| DOM element picker | Next priority |
| HTML table extraction | Next priority |
| Saved scraper templates | Later |
| Extraction history | Later |
| Advanced data transformations | Later |
| CSV and other export formats | Later |

**Recommended MVP philosophy:** Focus initially on API discovery, structured response parsing, simple pagination and JSON export. These features form the core product and can be tested independently before adding sophisticated DOM scraping.

---

# 20. Acceptance Criteria

The product should not be considered complete until the following criteria are satisfied.

**API discovery**
- The user can open a website and start network capture.
- The extension identifies relevant API requests.
- The user can inspect individual requests and responses.
- Response formats are correctly identified in representative test cases.

**Numeric and pagination**
- The extension detects page-number and offset parameters.
- It can infer increments from repeated requests.
- Users can override inferred settings.
- It can execute a bounded multi-page extraction.

**Data extraction**
- The user can select specific fields.
- The extension extracts structured records consistently.
- It handles invalid responses and interrupted requests appropriately.
- It provides a useful progress indicator.

**JSON export**
- The user can download a valid JSON file.
- The file contains the correct records and metadata.
- The user can choose a records-only export.
- No authentication credentials or session tokens appear in the export.

**Usability**
- The basic workflow is achievable without writing code.
- Errors are understandable.
- Permissions are explained.
- The user can pause or stop a job.
- The interface makes it clear which website and endpoint are being used.

---

# 21. Instructions for the AI Development Agent

The following instructions should be used when handing this specification to an AI coding agent.

## Development mandate

You are implementing Website Data Scout, a modular Chrome extension for discovering website API endpoints, extracting structured data, identifying numeric pagination and exporting results to JSON.

Treat this document as the product and technical specification.

### Required development principles

1. Use TypeScript throughout the extension.
2. Follow Chrome Manifest V3 requirements.
3. Keep the user interface, network discovery, parsing and extraction engines separate.
4. Use strongly typed interfaces for endpoints, scrape jobs and extracted records.
5. Implement API discovery before complex scraping functionality.
6. Make the application work with local sample websites and fixtures.
7. Include error handling from the beginning.
8. Preserve user choices during extraction.
9. Avoid overly broad permissions.
10. Do not store sensitive authentication information.
11. Keep network extraction bounded and rate limited.
12. Write automated tests alongside each functional module.

### Required development sequence

Do not attempt to implement every feature in a single development step.

Work through the implementation roadmap in order.

For every phase:

- Inspect the existing project structure.
- Implement the required functionality.
- Add the necessary types and tests.
- Verify that earlier phases still work.
- Document incomplete functionality.
- Provide clear instructions for the next phase.

### Code quality requirements

- Avoid large monolithic files.
- Use reusable components.
- Use asynchronous operations correctly.
- Use typed message interfaces.
- Avoid relying on service worker global state.
- Validate incoming messages.
- Sanitize untrusted data.
- Provide predictable error handling.
- Avoid unnecessary third-party dependencies.
- Do not use remote executable code.

### Final development objective

The finished application should allow an ordinary user with no programming experience to open a website, identify its data API, understand the response format, discover pagination settings, select useful fields, extract the records and download the results as a valid JSON file.

The extension should make this process visual, understandable and repeatable.

---

# 22. Official Technical References

Use these sources during implementation and verify API details against the documentation applicable to the target Chrome version.

1. [Chrome Extension Manifest V3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
2. [Chrome Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
3. [Chrome DevTools Network API](https://developer.chrome.com/docs/extensions/reference/api/devtools/network)
4. [Chrome WebRequest API](https://developer.chrome.com/docs/extensions/reference/api/webRequest)
5. [Chrome Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage)
6. [Chrome Service Worker Lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
7. [Chrome Downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads)

**End of specification.**