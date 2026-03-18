# ScrapeAI — Architecture

## Overview

ScrapeAI is a Chrome extension + local bridge server that lets Claude Code see what's happening in a browser tab in real time. It captures network requests, console logs, DOM structure, cookies, and page metadata, then streams that data to files that Claude Code can read.

## How It Works

```
Browser Tab
    |
    v
Chrome Extension (content.js + background.js)
    |  captures network, console, DOM, cookies
    |  sends snapshot every 3 seconds
    v
Bridge Server (bridge.js — Node.js HTTP on port 9877)
    |  receives POST /snapshot
    |  writes individual JSON files
    v
.scrapeai/ directory
    |  snapshot.json, network.json, console.json, etc.
    v
Claude Code (reads files on demand)
```

## File Structure

```
ScrapeAI/
  manifest.json          # Chrome extension manifest (v3)
  background.js          # Service worker — debugger API, network capture, bridge polling
  content.js             # Content script — panel UI, console capture, snapshot collection
  bridge.js              # Node.js HTTP server — receives data, writes files
  scrape-card.js         # Card Ladder scraper (standalone CLI tool)
  icons/
    icon16.png
    icon48.png
    icon128.png
  .scrapeai/             # Bridge output directory (gitignored)
    snapshot.json        # Full page snapshot (latest)
    network.json         # All captured network requests
    console.json         # Console logs
    dom.json             # DOM structure stats
    cookies.json         # Cookies
    page-info.json       # Page metadata
    token.txt            # Auto-extracted auth token
    network-log.jsonl    # Append-only network request history
  scraped/               # Scraper output directory
  .claude/
    skills/
      scrape.md          # /scrape skill for Claude Code
  docs/
    ARCHITECTURE.md      # This file
    COMPONENTS.md        # Component details
```

## Components

### Chrome Extension

**manifest.json** — Manifest V3 with permissions:
- `activeTab` — access current tab on click
- `scripting` — inject content script on demand
- `debugger` — Chrome Debugger API for network capture
- `storage` — extension state
- `host_permissions` for `http://127.0.0.1:9877/*` (bridge server)

**background.js** — Service worker that:
- Attaches Chrome Debugger to capture network requests (headers, bodies, responses)
- Manages bridge connections per tab (connect/disconnect/polling)
- Polls content script every 3 seconds for snapshots
- Merges network data with page snapshot and POSTs to bridge
- Cleans up on tab close or debugger detach

**content.js** — Injected on demand (not auto-inject to all tabs). Features:
- Console interception (log/warn/error/info/debug)
- Side panel UI built entirely with safe DOM methods (no innerHTML)
- 5 tabs: Network, Console, DOM/Scrape, Cookies, Page Info
- Bridge connection UI (Connect/Disconnect buttons, status bar)
- Snapshot collection (URL, title, DOM stats, meta tags, JSON-LD, tech detection)
- Page margin push when panel opens (doesn't overlay content)

### Bridge Server (bridge.js)

Standalone Node.js HTTP server (no dependencies). Runs on `http://127.0.0.1:9877`.

**Endpoints:**
- `GET /health` — returns `{ status: "ok" }`
- `POST /snapshot` — receives snapshot data, writes to .scrapeai/ files
- `GET /snapshot` — returns current snapshot.json

**Features:**
- Writes individual JSON files for each data type
- Auto-extracts Bearer auth tokens from network requests to `token.txt`
- Appends new network requests to `network-log.jsonl` (append-only history)
- Creates `.gitignore` in output dir to prevent committing captured data
- CORS-enabled for extension communication

### Card Ladder Scraper (scrape-card.js)

CLI tool for scraping Card Ladder's sales archive API.

```bash
node scrape-card.js "mew ex 347" --limit 200
```

- Reads auth token from `.scrapeai/token.txt` or extracts from `network.json`
- Paginates through Card Ladder's search API (Cloud Run service)
- Outputs JSON + CSV to `scraped/` directory
- 500ms delay between pages

### /scrape Skill

Located at `.claude/skills/scrape.md`. When invoked, Claude Code:
1. Checks bridge connection status
2. Analyzes captured network traffic
3. Extracts auth tokens
4. Offers scraping options
5. Runs scrapers and reports results

## Workflow

1. `node bridge.js` — start the bridge server
2. Navigate to target website in Chrome
3. Click ScrapeAI extension icon — opens side panel
4. Click "Connect to Claude Code" — starts 3-second polling
5. Browse the site — extension captures all network requests
6. In Claude Code, read `.scrapeai/` files to analyze the site
7. Use captured API endpoints and auth tokens to build scrapers

## Key Design Decisions

- **On-demand injection** — Extension only activates on the tab where you click the icon, not all tabs
- **Debugger API for network capture** — More reliable than service worker fetch interception, captures all request/response headers
- **File-based communication** — Simple, no WebSocket complexity, Claude Code can read files natively
- **3-second polling** — Balance between freshness and browser performance
- **Safe DOM construction** — No innerHTML anywhere in content.js to prevent XSS
