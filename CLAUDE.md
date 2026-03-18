# ScrapeAI

Chrome extension + bridge server that gives Claude Code live visibility into any browser tab.

## Architecture

```
Chrome Tab ──► Extension (content.js + background.js)
                    │
                    │ POST /snapshot (every 3s)
                    ▼
              Bridge Server (bridge.js, port 9877)
                    │
                    │ Writes JSON files
                    ▼
              .scrapeai/ directory ◄── Claude Code reads these
```

## Quick Start

### 1. Start the bridge server
```bash
node bridge.js
```
This writes live data to `.scrapeai/` in the current working directory.

### 2. Activate on a tab
- Click the ScrapeAI extension icon on the target tab
- Click "Connect to Claude Code" in the panel header
- Close the panel if desired - the bridge stays connected

### 3. Read the data
Claude Code can read these files at any time:
- `.scrapeai/snapshot.json` - Full page snapshot (network, console, DOM, cookies, page info)
- `.scrapeai/network.json` - All captured network requests with headers, status, size
- `.scrapeai/console.json` - Console logs, warnings, errors
- `.scrapeai/dom.json` - Page structure stats
- `.scrapeai/cookies.json` - All cookies
- `.scrapeai/page-info.json` - Meta tags, detected technologies
- `.scrapeai/network-log.jsonl` - Append-only request history
- `.scrapeai/token.txt` - Latest auth token (extracted from captured requests)

### 4. Run the scraper
```bash
node scrape-card.js "card name" --limit 100
```
Outputs JSON + CSV to `scraped/` directory.

## Key Files

| File | Purpose |
|---|---|
| `manifest.json` | Chrome extension manifest (MV3) |
| `background.js` | Service worker: debugger API network capture, bridge streaming |
| `content.js` | Injected panel UI + snapshot collection (only on clicked tab) |
| `bridge.js` | Local Node.js HTTP server, writes `.scrapeai/` files |
| `scrape-card.js` | CLI scraper using captured auth tokens |

## Extension Behavior
- Content script is **not** auto-injected. It only runs on the tab where you click the extension icon.
- The debugger attaches per-tab. Only the activated tab's network traffic is captured.
- Bridge connection is per-tab. Multiple tabs can connect independently.

## Token Handling
- Auth tokens are extracted from captured network requests and saved to `.scrapeai/token.txt`
- Firebase JWT tokens expire after 1 hour
- To refresh: just browse the target site with the extension active - new tokens are captured automatically

## Skills
- `/scrape` - Quick-start scraping workflow. Checks bridge status, reads snapshot, and can run scraper.
