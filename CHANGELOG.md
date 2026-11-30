# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-11-30

First open-source release.

### Changed
- Every feature is free: scheduled runs, templates, the list → detail wizard, transformations and filters, Excel and NDJSON export, Python script export and the higher job limits. License keys and upgrade screens are gone.
- New "Clear Slate" colour scheme with bundled Inter and JetBrains Mono fonts (no remote font requests).
- API and visual scraping have equal weight, with a four-step layout and clearer headings.

### Added
- Scheduled scraping is always visible: a toolbar badge (**ON**, **RUN**, or the number of new changes), a bar in the side panel and popup with **Stop all**, and a list of every schedule on the Home screen with pause, run now and delete.
- Page-scraping runs open their tab in a labelled tab group, **"Data Scout · scheduled run"**, which is closed when the run ends.
- **Stop this run** stops a scheduled run in progress.
- `npm run package` builds a release zip; GitHub Actions run checks on every push and attach the zip to tagged releases.

### Fixed
- Schedules no longer fire missed runs when Chrome starts; runs missed while Chrome was closed are skipped and noted on the schedule.
- Scheduled tabs left over from a crash, or restored by Chrome on startup, are closed.
- The in-page request recorder stays idle unless the tab is being recorded, so it no longer slows down websites.
- Faster results and export previews for large extractions.
- Step 1 no longer shows as done when the chosen request has been cleared.

## [0.1.0]

Initial private version.
