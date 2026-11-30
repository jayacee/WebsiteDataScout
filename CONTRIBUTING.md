# Contributing

Thanks for helping improve Website Data Scout. These are just general guidelines for future forks/copies since this project is not actively being maintained.

## Getting started

```bash
npm ci
npm run build        # typecheck + build into dist/
npm test             # unit and integration tests
npm run test-site    # local test website on http://localhost:4400
```

Load `dist/` in `chrome://extensions` (Developer mode → **Load unpacked**). After a rebuild, click the reload icon on the extension card and reload the pages you test on.

Use the Node version in `.nvmrc` (any Node 20+ works). The Python integration tests need Python 3.9+; the page-scraping case also needs `pip install beautifulsoup4` and is skipped without it.

## Pull requests

- Keep each pull request to one change, and describe what it fixes and how you tested it.
- Run `npm run typecheck` and `npm test` before opening it; CI runs both plus a build.
- Add or update tests for behaviour changes. Pure logic lives outside React components so it can be tested directly.
- Note user-visible changes in `CHANGELOG.md` under an **Unreleased** heading.

## Ground rules for scraping features

The extension is for collecting data people are allowed to collect. Changes that bypass logins, CAPTCHAs, paywalls or rate limits, rotate identities, or store credentials will not be accepted. Requests stay sequential and bounded, only read-only requests are replayed, and cookies and tokens are never stored or exported.

## Code style

TypeScript in strict mode, two-space indentation, and the colour tokens in `src/sidepanel/styles.css` rather than literal colours. Text must keep at least 4.5:1 contrast in both light and dark themes.

## Releases

Maintainers bump the version in `package.json`, `manifest.json`, `TOOL_VERSION` in `src/export/export-schema.ts` and the version and `USER_AGENT` in `src/export/python/scraper_runtime.py`, update the changelog, and push a `vX.Y.Z` tag. The release workflow builds the zip and publishes a GitHub release.
