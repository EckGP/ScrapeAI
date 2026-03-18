#!/usr/bin/env node
/**
 * ScrapeAI - Card Ladder Scraper
 *
 * Quick scraper for a specific card's sales history.
 * Uses the auth token captured by the Chrome extension.
 *
 * Usage:
 *   node scrape-card.js "mew ex 347"
 *   node scrape-card.js "charizard 006" --limit 200
 */

const https = require("https");
const fs = require("fs");
const path = require("path");

const API_BASE = "search-zzvl7ri3bq-uc.a.run.app";
const TOKEN_PATH = path.join(__dirname, ".scrapeai", "token.txt");
const OUTPUT_DIR = path.join(__dirname, "scraped");

// Parse args
const args = process.argv.slice(2);
let query = "";
let maxResults = 100;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--limit" && args[i + 1]) {
    maxResults = parseInt(args[i + 1]);
    i++;
  } else if (!args[i].startsWith("--")) {
    query = args[i];
  }
}

if (!query) {
  console.error("Usage: node scrape-card.js <card name> [--limit N]");
  process.exit(1);
}

// Read token - try token.txt first, then extract from network.json
let token;
const NETWORK_PATH = path.join(__dirname, ".scrapeai", "network.json");

function extractTokenFromNetwork() {
  try {
    const reqs = JSON.parse(fs.readFileSync(NETWORK_PATH, "utf8"));
    for (const r of reqs) {
      if (r.headers?.Authorization && r.method !== "OPTIONS") {
        return r.headers.Authorization.replace("Bearer ", "");
      }
    }
  } catch { /* no network file */ }
  return null;
}

try {
  token = fs.readFileSync(TOKEN_PATH, "utf8").trim();
} catch {
  token = extractTokenFromNetwork();
  if (token) {
    fs.mkdirSync(path.dirname(TOKEN_PATH), { recursive: true });
    fs.writeFileSync(TOKEN_PATH, token);
    console.log("Auto-extracted token from bridge network capture.");
  }
}

if (!token) {
  console.error(
    "No auth token found.\n\n" +
      "To fix this:\n" +
      "  1. Run: node bridge.js\n" +
      "  2. Click the ScrapeAI extension icon on your Card Ladder tab\n" +
      "  3. Click 'Connect to Claude Code' in the panel\n" +
      "  4. Browse the site briefly so network requests are captured\n" +
      "  5. Re-run this scraper\n"
  );
  process.exit(1);
}

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

function fetch(urlPath) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: API_BASE,
      path: urlPath,
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
        Referer: "https://app.cardladder.com/",
      },
    };

    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          reject(
            new Error(`HTTP ${res.statusCode}: ${data.slice(0, 200)}`)
          );
          return;
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Invalid JSON: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function scrapeSalesHistory(query, maxResults) {
  const pageSize = 50;
  let page = 0;
  let allResults = [];
  let totalHits = null;

  console.log(`\nSearching sales for: "${query}"`);
  console.log("=".repeat(50));

  while (allResults.length < maxResults) {
    const encodedQuery = encodeURIComponent(query);
    const urlPath = `/search?index=salesarchive&query=${encodedQuery}&page=${page}&limit=${pageSize}&sort=date&direction=desc`;

    process.stdout.write(
      `  Fetching page ${page} (${allResults.length}/${totalHits || "?"} results)...`
    );

    try {
      const data = await fetch(urlPath);

      if (totalHits === null) {
        totalHits = data.total || data.hits?.total || "unknown";
        console.log(` found ${totalHits} total sales`);
      } else {
        console.log(" ok");
      }

      const hits = data.hits || data.results || data.data || [];
      if (hits.length === 0) {
        console.log("  No more results.");
        break;
      }

      allResults.push(...hits);
      page++;

      // Polite delay between requests
      if (allResults.length < maxResults && hits.length === pageSize) {
        await sleep(500);
      } else {
        break;
      }
    } catch (e) {
      console.error(`\n  Error: ${e.message}`);
      if (e.message.includes("401") || e.message.includes("403")) {
        console.error(
          "\n  Token expired! Browse Card Ladder again with the extension to refresh it."
        );
      }
      break;
    }
  }

  return { results: allResults.slice(0, maxResults), total: totalHits };
}

async function scrapeCardDetail(saleId) {
  const urlPath = `/doc?index=salesarchive&id=${encodeURIComponent(saleId)}`;
  return fetch(urlPath);
}

async function main() {
  console.log("Card Ladder Scraper");
  console.log(`Token: ${token.slice(0, 20)}...`);

  // 1. Get sales history
  const { results, total } = await scrapeSalesHistory(query, maxResults);

  if (results.length === 0) {
    console.log("\nNo results found.");
    return;
  }

  // 2. Print summary
  console.log(`\nCollected ${results.length} sales (of ${total} total)`);
  console.log("-".repeat(50));

  // Try to extract key fields from first result to understand the schema
  const sample = results[0];
  const fields = Object.keys(sample);
  console.log(`\nFields in each sale record: ${fields.join(", ")}`);

  // Print first 5 results as preview
  console.log("\nPreview (first 5 results):");
  console.log("-".repeat(50));
  results.slice(0, 5).forEach((r, i) => {
    const title = r.title || r.name || r.cardName || r.description || "N/A";
    const price =
      r.price || r.salePrice || r.soldPrice || r.amount || "N/A";
    const date = r.date || r.saleDate || r.soldDate || r.endDate || "N/A";
    const source = r.source || r.platform || r.marketplace || "N/A";
    const grade = r.grade || r.condition || "N/A";
    console.log(
      `  ${i + 1}. ${title}\n     Price: $${price} | Date: ${date} | Grade: ${grade} | Source: ${source}`
    );
  });

  // 3. Save to file
  const safeQuery = query.replace(/[^a-z0-9]/gi, "_").toLowerCase();
  const timestamp = new Date().toISOString().split("T")[0];
  const filename = `${safeQuery}_${timestamp}.json`;
  const outputPath = path.join(OUTPUT_DIR, filename);

  const output = {
    query,
    scrapedAt: new Date().toISOString(),
    totalAvailable: total,
    resultsCollected: results.length,
    results,
  };

  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));
  console.log(`\nSaved to: ${outputPath}`);

  // 4. Also save a CSV for quick viewing
  const csvPath = path.join(OUTPUT_DIR, `${safeQuery}_${timestamp}.csv`);
  const csvFields = fields.filter(
    (f) => typeof sample[f] !== "object" || sample[f] === null
  );
  const csvHeader = csvFields.join(",");
  const csvRows = results.map((r) =>
    csvFields
      .map((f) => {
        const val = r[f];
        if (val === null || val === undefined) return "";
        const str = String(val);
        // Escape CSV
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
          return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
      })
      .join(",")
  );
  fs.writeFileSync(csvPath, csvHeader + "\n" + csvRows.join("\n"));
  console.log(`Saved CSV: ${csvPath}`);
}

main().catch((e) => {
  console.error("Fatal error:", e.message);
  process.exit(1);
});
