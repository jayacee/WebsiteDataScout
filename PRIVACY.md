# Privacy

Website Data Scout has no server. It sends nothing to its authors or anyone else, has no analytics, and loads no remote code or fonts.

## What is stored, and where

Everything stays in your browser profile:

| Data | Where | Kept until |
|---|---|---|
| Recorded requests and responses (cookies, tokens and sensitive values removed) | IndexedDB | You clear them, or the recording limit is reached |
| Extracted records and job progress | IndexedDB | You delete the extraction |
| Scraper setups, templates, schedules, settings | `chrome.storage.local` / `sync` | You delete them |
| Which tab is recording, the current scheduled run | `chrome.storage.session` | Chrome closes |

**Home → Delete all data** removes all of it. Removing the extension removes it too.

## Network requests

The extension makes requests only to websites you set up a scraper for, only when you run, test or schedule it, one at a time with a delay. Requests go out the way the website's own requests do, so they use your existing session with that site; the extension never reads, stores or exports those cookies. Page scraping loads pages in a tab like a normal visit.

## Permissions

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Pick elements, extract data and record requests in the tab you are using |
| Website access (optional, per site) | Asked for when you click **Start recording**, **Run** or **Schedule** on a site; can be removed in Chrome's extension settings |
| `storage` | Save setups, templates, schedules and settings |
| `sidePanel` | The main interface |
| `offscreen` | Parse HTML and XML and store data in the background |
| `alarms` | Run schedules at the times you choose |
| `tabGroups` | Label the background tab a scheduled run opens |
| `notifications` (optional) | Tell you when a scheduled run finds changes, only if you turn it on |
