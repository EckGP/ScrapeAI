#!/usr/bin/env node
/**
 * ScrapeAI Bridge Server
 *
 * Run this in your project directory:
 *   node bridge.js
 *
 * It starts a local HTTP server on port 9877 that:
 * - Receives data from the Chrome extension
 * - Writes it to .scrapeai/ directory for Claude Code to read
 *
 * CORS-enabled so the extension can POST to it.
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.SCRAPEAI_PORT || 9877;
const OUTPUT_DIR = path.join(process.cwd(), ".scrapeai");

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// Write the gitignore
fs.writeFileSync(path.join(OUTPUT_DIR, ".gitignore"), "*\n");

const server = http.createServer((req, res) => {
  // CORS headers for extension
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // Health check
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", dir: OUTPUT_DIR }));
    return;
  }

  // Receive snapshot from extension
  if (req.method === "POST" && req.url === "/snapshot") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        const data = JSON.parse(body);
        const timestamp = new Date().toISOString();
        data._receivedAt = timestamp;

        // Write full snapshot
        fs.writeFileSync(
          path.join(OUTPUT_DIR, "snapshot.json"),
          JSON.stringify(data, null, 2)
        );

        // Write individual files for easy reading
        if (data.network) {
          fs.writeFileSync(
            path.join(OUTPUT_DIR, "network.json"),
            JSON.stringify(data.network, null, 2)
          );
        }
        if (data.console) {
          fs.writeFileSync(
            path.join(OUTPUT_DIR, "console.json"),
            JSON.stringify(data.console, null, 2)
          );
        }
        if (data.dom) {
          fs.writeFileSync(
            path.join(OUTPUT_DIR, "dom.json"),
            JSON.stringify(data.dom, null, 2)
          );
        }
        if (data.cookies) {
          fs.writeFileSync(
            path.join(OUTPUT_DIR, "cookies.json"),
            JSON.stringify(data.cookies, null, 2)
          );
        }
        if (data.pageInfo) {
          fs.writeFileSync(
            path.join(OUTPUT_DIR, "page-info.json"),
            JSON.stringify(data.pageInfo, null, 2)
          );
        }

        // Auto-extract and save auth tokens
        if (data.network) {
          for (const r of data.network) {
            if (r.headers?.Authorization && r.method !== "OPTIONS") {
              const token = r.headers.Authorization.replace("Bearer ", "");
              const tokenPath = path.join(OUTPUT_DIR, "token.txt");
              const existing = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, "utf8").trim() : "";
              if (token !== existing) {
                fs.writeFileSync(tokenPath, token);
                console.log(`  [token] Auth token saved to token.txt`);
              }
              break;
            }
          }
        }

        // Append to network log (append-only for history)
        if (data.network && data.network.length > 0) {
          const logPath = path.join(OUTPUT_DIR, "network-log.jsonl");
          const lines = data.network
            .filter((r) => r._new)
            .map((r) => JSON.stringify({ ...r, _ts: timestamp }))
            .join("\n");
          if (lines) {
            fs.appendFileSync(logPath, lines + "\n");
          }
        }

        console.log(
          `[${new Date().toLocaleTimeString()}] Snapshot received: ${data.url || "unknown"} | ` +
            `${(data.network || []).length} requests, ${(data.console || []).length} logs`
        );

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        console.error("Error processing snapshot:", e.message);
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // Get current snapshot (for extension to verify connection)
  if (req.method === "GET" && req.url === "/snapshot") {
    const snapshotPath = path.join(OUTPUT_DIR, "snapshot.json");
    if (fs.existsSync(snapshotPath)) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(fs.readFileSync(snapshotPath, "utf8"));
    } else {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ empty: true }));
    }
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║         ScrapeAI Bridge Server               ║
  ╠══════════════════════════════════════════════╣
  ║  Running on: http://127.0.0.1:${PORT}          ║
  ║  Output dir: ${OUTPUT_DIR.length > 30 ? "..." + OUTPUT_DIR.slice(-30) : OUTPUT_DIR.padEnd(30)}  ║
  ║                                              ║
  ║  Files written to .scrapeai/:                ║
  ║    snapshot.json   - Full page snapshot       ║
  ║    network.json    - Network requests         ║
  ║    console.json    - Console logs             ║
  ║    dom.json        - DOM structure            ║
  ║    cookies.json    - Cookies                  ║
  ║    page-info.json  - Page metadata            ║
  ║    network-log.jsonl - Request history        ║
  ║                                              ║
  ║  Claude Code can read these files anytime.   ║
  ╚══════════════════════════════════════════════╝
  `);
});
