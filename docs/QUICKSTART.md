# ScrapeAI — Quick Start

## Setup

### 1. Install the Chrome Extension

1. Open `chrome://extensions` in Chrome
2. Enable "Developer mode" (top right toggle)
3. Click "Load unpacked"
4. Select the `c:\Projects\ScrapeAI` directory
5. The ScrapeAI icon appears in your toolbar

### 2. Start the Bridge Server

```bash
cd c:\Projects\ScrapeAI
node bridge.js
```

You should see the startup banner with the port and output directory.

### 3. Connect a Tab

1. Navigate to the website you want to analyze
2. Click the ScrapeAI extension icon in your toolbar
3. The side panel opens with Network, Console, DOM, Cookies, and Page Info tabs
4. Click "Connect to Claude Code" in the panel header
5. The status bar turns green — data is now streaming to `.scrapeai/`

### 4. Use with Claude Code

In Claude Code, you can now read the captured data:

```
Read .scrapeai/snapshot.json     — full page snapshot
Read .scrapeai/network.json      — all network requests with headers
Read .scrapeai/console.json      — console logs
Read .scrapeai/page-info.json    — page metadata and detected technologies
Read .scrapeai/token.txt         — auto-extracted auth token (if found)
```

Or use the `/scrape` skill:
```
/scrape
```

This will automatically check the bridge status, analyze traffic, and offer scraping options.

## Common Tasks

### Analyze a website's API surface

1. Connect the extension to the tab
2. Browse around the site (click links, scroll, search)
3. Ask Claude Code to read `.scrapeai/network.json`
4. Claude will identify API endpoints, auth mechanisms, and pagination patterns

### Extract an auth token

The bridge automatically saves Bearer tokens to `.scrapeai/token.txt`. If the site uses a different auth mechanism, check `.scrapeai/network.json` for the relevant headers.

### Build a scraper

Once Claude has analyzed the API surface, ask it to build a scraper. It has all the endpoint details, headers, and auth tokens needed.

## Troubleshooting

**Bridge won't start (EADDRINUSE)**
The bridge is already running. Check your terminal windows or kill the process:
```bash
npx kill-port 9877
```

**Extension doesn't capture network requests**
Make sure you clicked "Connect to Claude Code" in the panel. The debugger attaches when you connect.

**Token expired**
Auth tokens typically expire after ~1 hour. Browse the site again to generate new requests with a fresh token. The bridge will auto-update `token.txt`.

**Can't see the page behind the panel**
Click "ESC to close" to close the panel. The bridge connection stays active even with the panel closed. Or just use the panel — the page content is pushed to the left, not overlaid.
