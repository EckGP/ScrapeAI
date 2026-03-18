// Capture console messages before anything else runs
(function () {
  if (window.__scrapeAIInjected) return;
  window.__scrapeAIInjected = true;

  const consoleLogs = [];
  const MAX_LOGS = 500;

  // Intercept console methods
  const originalConsole = {};
  ["log", "warn", "error", "info", "debug"].forEach((method) => {
    originalConsole[method] = console[method].bind(console);
    console[method] = function (...args) {
      consoleLogs.push({
        type: method,
        message: args
          .map((a) => {
            try {
              return typeof a === "object" ? JSON.stringify(a, null, 2) : String(a);
            } catch {
              return String(a);
            }
          })
          .join(" "),
        timestamp: Date.now(),
      });
      if (consoleLogs.length > MAX_LOGS) consoleLogs.shift();
      originalConsole[method].apply(console, args);
    };
  });

  // Capture uncaught errors
  window.addEventListener("error", (e) => {
    consoleLogs.push({
      type: "error",
      message: `${e.message} (${e.filename}:${e.lineno}:${e.colno})`,
      timestamp: Date.now(),
    });
  });

  window.addEventListener("unhandledrejection", (e) => {
    consoleLogs.push({
      type: "error",
      message: `Unhandled Promise Rejection: ${e.reason}`,
      timestamp: Date.now(),
    });
  });

  // Panel state
  let panelFrame = null;
  let isOpen = false;

  // --- Utility functions ---

  function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function shortenUrl(url) {
    try {
      const u = new URL(url);
      return u.pathname + u.search;
    } catch {
      return url;
    }
  }

  function statusClass(status) {
    if (!status) return "";
    if (status >= 200 && status < 300) return "s2xx";
    if (status >= 300 && status < 400) return "s3xx";
    if (status >= 400 && status < 500) return "s4xx";
    if (status >= 500) return "s5xx";
    return "";
  }

  function formatSize(bytes) {
    if (bytes === null || bytes === undefined) return "-";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function buildCurl(req) {
    let cmd = `curl '${req.url}'`;
    if (req.method !== "GET") cmd += ` -X ${req.method}`;
    if (req.headers) {
      for (const [k, v] of Object.entries(req.headers)) {
        cmd += ` \\\n  -H '${k}: ${v}'`;
      }
    }
    if (req.postData) {
      cmd += ` \\\n  --data-raw '${req.postData.replace(/'/g, "'\\''")}'`;
    }
    return cmd;
  }

  function getUniqueSelector(el) {
    if (el.id) return `#${el.id}`;
    const path = [];
    let current = el;
    while (current && current !== document.body && path.length < 4) {
      let selector = current.tagName.toLowerCase();
      if (current.className && typeof current.className === "string") {
        const cls = current.className
          .trim()
          .split(/\s+/)
          .filter((c) => !c.startsWith("scrapeai"))
          .slice(0, 2)
          .join(".");
        if (cls) selector += "." + cls;
      }
      path.unshift(selector);
      current = current.parentElement;
    }
    return path.join(" > ");
  }

  // --- Safe DOM helpers (avoid raw innerHTML for security) ---

  function createEl(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") el.className = v;
        else if (k === "style" && typeof v === "string") el.setAttribute("style", v);
        else if (k === "title") el.title = v;
        else if (k.startsWith("data-")) el.setAttribute(k, v);
        else el.setAttribute(k, v);
      }
    }
    if (children) {
      if (typeof children === "string") {
        el.textContent = children;
      } else if (Array.isArray(children)) {
        children.forEach((c) => { if (c) el.appendChild(c); });
      }
    }
    return el;
  }

  function textSpan(cls, text) {
    const s = document.createElement("span");
    if (cls) s.className = cls;
    s.textContent = text;
    return s;
  }

  // --- Build panel DOM safely ---

  function buildPanelDOM() {
    const container = createEl("div", { class: "panel-container" });

    // Header
    const header = createEl("div", { class: "header" });
    const titleDiv = createEl("div", { class: "title" });
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "#f0883e");
    svg.setAttribute("stroke-width", "2");
    const svgPath = document.createElementNS(svgNS, "path");
    svgPath.setAttribute("d", "M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z");
    svg.appendChild(svgPath);
    titleDiv.appendChild(svg);
    titleDiv.appendChild(document.createTextNode(" ScrapeAI"));
    header.appendChild(titleDiv);
    const headerRight = createEl("div", { style: "display:flex;align-items:center;gap:6px;" });
    // Show Export Orders button on Whatnot orders page
    if (location.hostname.includes("whatnot.com") && location.pathname.includes("/orders")) {
      const exportBtn = createEl("button", { class: "bridge-btn", id: "export-orders-btn", style: "background:#7c3aed;" }, "Export Orders");
      headerRight.appendChild(exportBtn);
    }
    headerRight.appendChild(createEl("button", { class: "bridge-btn", id: "bridge-btn" }, "Connect to Claude Code"));
    headerRight.appendChild(createEl("button", { class: "close-btn", id: "close-panel" }, "ESC to close"));
    header.appendChild(headerRight);
    container.appendChild(header);

    // Bridge status bar (hidden by default)
    const bridgeBar = createEl("div", { class: "bridge-bar", id: "bridge-bar", style: "display:none;" });
    const bridgeDot = createEl("span", { class: "bridge-dot", id: "bridge-dot" });
    bridgeBar.appendChild(bridgeDot);
    bridgeBar.appendChild(createEl("span", { id: "bridge-status-text" }, "Connected to Claude Code"));
    bridgeBar.appendChild(createEl("button", { class: "bridge-disconnect", id: "bridge-disconnect" }, "Disconnect"));
    container.appendChild(bridgeBar);

    // Tabs
    const tabDefs = [
      { id: "network", label: "Network", badge: "net-count" },
      { id: "console", label: "Console", badge: "console-count" },
      { id: "dom", label: "DOM / Scrape", badge: null },
      { id: "cookies", label: "Cookies", badge: null },
      { id: "headers", label: "Page Info", badge: null },
    ];
    const tabsBar = createEl("div", { class: "tabs" });
    tabDefs.forEach((t, i) => {
      const btn = createEl("button", { class: i === 0 ? "tab active" : "tab", "data-tab": t.id }, t.label);
      if (t.badge) {
        const badge = createEl("span", { class: "badge", id: t.badge, style: "display:none" }, "0");
        btn.appendChild(document.createTextNode(" "));
        btn.appendChild(badge);
      }
      tabsBar.appendChild(btn);
    });
    container.appendChild(tabsBar);

    // Content wrapper
    const content = createEl("div", { class: "content" });

    // --- Network tab ---
    const netPanel = createEl("div", { class: "tab-panel active", id: "panel-network" });

    const netToolbar = createEl("div", { class: "toolbar" });
    netToolbar.appendChild(createEl("button", { id: "capture-btn" }, "Start Capture"));
    netToolbar.appendChild(createEl("input", { type: "text", id: "net-filter", placeholder: "Filter URLs..." }));
    netToolbar.appendChild(createEl("button", { id: "clear-net" }, "Clear"));
    netPanel.appendChild(netToolbar);

    const typeFilters = createEl("div", { class: "filter-pills", id: "type-filters" });
    [["all","All"],["XHR","XHR"],["Fetch","Fetch"],["Document","Doc"],["Script","JS"],["Stylesheet","CSS"],["Image","Img"],["Font","Font"]].forEach(([val, label], i) => {
      typeFilters.appendChild(createEl("button", { class: i === 0 ? "pill active" : "pill", "data-type": val }, label));
    });
    netPanel.appendChild(typeFilters);

    netPanel.appendChild(createEl("div", { class: "request-list", id: "request-list" }));

    // Request detail
    const reqDetail = createEl("div", { class: "request-detail", id: "request-detail" });
    const detailHeader = createEl("div", { class: "detail-header" });
    detailHeader.appendChild(createEl("button", { class: "back-btn", id: "detail-back" }, "\u2190"));
    const detailTitle = createEl("span", { id: "detail-title", style: "color:#c9d1d9;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;" });
    detailHeader.appendChild(detailTitle);
    detailHeader.appendChild(createEl("button", { class: "copy-btn", id: "copy-curl" }, "Copy cURL"));
    reqDetail.appendChild(detailHeader);
    reqDetail.appendChild(createEl("div", { class: "detail-body", id: "detail-body" }));
    netPanel.appendChild(reqDetail);
    content.appendChild(netPanel);

    // --- Console tab ---
    const conPanel = createEl("div", { class: "tab-panel", id: "panel-console" });
    const conToolbar = createEl("div", { class: "toolbar" });
    conToolbar.appendChild(createEl("input", { type: "text", id: "console-filter", placeholder: "Filter console..." }));
    conToolbar.appendChild(createEl("button", { id: "clear-console" }, "Clear"));
    conPanel.appendChild(conToolbar);

    const levelFilters = createEl("div", { class: "filter-pills", id: "level-filters" });
    [["all","All"],["error","Errors"],["warn","Warnings"],["log","Logs"],["info","Info"]].forEach(([val, label], i) => {
      levelFilters.appendChild(createEl("button", { class: i === 0 ? "pill active" : "pill", "data-level": val }, label));
    });
    conPanel.appendChild(levelFilters);
    conPanel.appendChild(createEl("div", { class: "request-list", id: "console-list" }));
    content.appendChild(conPanel);

    // --- DOM tab ---
    const domPanel = createEl("div", { class: "tab-panel", id: "panel-dom" });
    const domToolbar = createEl("div", { class: "toolbar" });
    domToolbar.appendChild(createEl("button", { id: "scan-dom" }, "Scan Page"));
    domToolbar.appendChild(createEl("button", { id: "copy-selectors" }, "Copy All Selectors"));
    domPanel.appendChild(domToolbar);
    domPanel.appendChild(createEl("div", { id: "dom-results", style: "overflow-y:auto;flex:1;" }));
    content.appendChild(domPanel);

    // --- Cookies tab ---
    const cookiePanel = createEl("div", { class: "tab-panel", id: "panel-cookies" });
    const cookieToolbar = createEl("div", { class: "toolbar" });
    cookieToolbar.appendChild(createEl("button", { id: "refresh-cookies" }, "Refresh"));
    cookieToolbar.appendChild(createEl("button", { id: "copy-cookies" }, "Copy All"));
    cookiePanel.appendChild(cookieToolbar);
    cookiePanel.appendChild(createEl("div", { id: "cookie-list", class: "request-list" }));
    content.appendChild(cookiePanel);

    // --- Page Info tab ---
    const infoPanel = createEl("div", { class: "tab-panel", id: "panel-headers" });
    const infoToolbar = createEl("div", { class: "toolbar" });
    infoToolbar.appendChild(createEl("button", { id: "refresh-info" }, "Refresh"));
    infoPanel.appendChild(infoToolbar);
    infoPanel.appendChild(createEl("div", { id: "page-info", style: "overflow-y:auto;flex:1;padding:12px;" }));
    content.appendChild(infoPanel);

    container.appendChild(content);

    // Summary bar
    const summaryBar = createEl("div", { class: "summary-bar" });
    summaryBar.appendChild(createEl("span", { id: "summary-left" }));
    summaryBar.appendChild(createEl("span", { id: "summary-right" }));
    container.appendChild(summaryBar);

    return container;
  }

  function createPanel() {
    panelFrame = document.createElement("div");
    panelFrame.id = "scrapeai-panel";

    const shadow = panelFrame.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
      }
      * {
        box-sizing: border-box;
      }
      .panel-container {
        position: fixed;
        top: 0;
        right: -520px;
        width: 520px;
        height: 100vh;
        background: #0d1117;
        color: #c9d1d9;
        font-family: 'Cascadia Code', 'Fira Code', 'JetBrains Mono', 'Consolas', monospace;
        font-size: 12px;
        z-index: 2147483647;
        display: flex;
        flex-direction: column;
        border-left: 2px solid #f0883e;
        box-shadow: -4px 0 24px rgba(0,0,0,0.5);
        transition: right 0.25s cubic-bezier(0.4, 0, 0.2, 1);
        overflow: hidden;
      }
      .panel-container.open {
        right: 0;
      }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
        background: #161b22;
        border-bottom: 1px solid #30363d;
        flex-shrink: 0;
      }
      .header .title {
        font-size: 14px;
        font-weight: 700;
        color: #f0883e;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .header .title svg {
        width: 18px;
        height: 18px;
      }
      .close-btn {
        background: none;
        border: 1px solid #30363d;
        color: #8b949e;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 4px;
        font-size: 12px;
        font-family: inherit;
      }
      .close-btn:hover {
        color: #c9d1d9;
        border-color: #8b949e;
      }
      .tabs {
        display: flex;
        background: #161b22;
        border-bottom: 1px solid #30363d;
        flex-shrink: 0;
        overflow-x: auto;
      }
      .tab {
        padding: 8px 14px;
        cursor: pointer;
        color: #8b949e;
        border-bottom: 2px solid transparent;
        white-space: nowrap;
        font-family: inherit;
        font-size: 12px;
        background: none;
        border-top: none;
        border-left: none;
        border-right: none;
        transition: color 0.15s, border-color 0.15s;
      }
      .tab:hover { color: #c9d1d9; }
      .tab.active {
        color: #f0883e;
        border-bottom-color: #f0883e;
      }
      .tab .badge {
        background: #da3633;
        color: #fff;
        border-radius: 8px;
        padding: 1px 6px;
        font-size: 10px;
        margin-left: 4px;
      }
      .content {
        flex: 1;
        overflow-y: auto;
        padding: 0;
      }
      .content::-webkit-scrollbar { width: 6px; }
      .content::-webkit-scrollbar-track { background: #0d1117; }
      .content::-webkit-scrollbar-thumb { background: #30363d; border-radius: 3px; }
      .tab-panel { display: none; height: 100%; }
      .tab-panel.active { display: flex; flex-direction: column; }
      .toolbar {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 12px;
        background: #161b22;
        border-bottom: 1px solid #21262d;
        flex-shrink: 0;
      }
      .toolbar input[type="text"] {
        flex: 1;
        background: #0d1117;
        border: 1px solid #30363d;
        color: #c9d1d9;
        padding: 4px 8px;
        border-radius: 4px;
        font-family: inherit;
        font-size: 11px;
        outline: none;
      }
      .toolbar input[type="text"]:focus { border-color: #f0883e; }
      .toolbar button, .action-btn {
        background: #21262d;
        border: 1px solid #30363d;
        color: #c9d1d9;
        padding: 4px 10px;
        border-radius: 4px;
        cursor: pointer;
        font-family: inherit;
        font-size: 11px;
        white-space: nowrap;
      }
      .toolbar button:hover, .action-btn:hover {
        background: #30363d;
      }
      .toolbar button.active-capture {
        background: #da3633;
        border-color: #da3633;
        color: #fff;
      }
      .filter-pills {
        display: flex;
        gap: 4px;
        padding: 6px 12px;
        flex-wrap: wrap;
        border-bottom: 1px solid #21262d;
        flex-shrink: 0;
      }
      .pill {
        background: #21262d;
        border: 1px solid #30363d;
        color: #8b949e;
        padding: 2px 8px;
        border-radius: 10px;
        cursor: pointer;
        font-size: 10px;
        font-family: inherit;
      }
      .pill.active { background: #f0883e22; border-color: #f0883e; color: #f0883e; }
      .request-list {
        flex: 1;
        overflow-y: auto;
      }
      .request-item {
        padding: 6px 12px;
        border-bottom: 1px solid #21262d;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .request-item:hover { background: #161b22; }
      .request-item .method {
        font-weight: 700;
        min-width: 40px;
        font-size: 10px;
      }
      .request-item .method.get { color: #3fb950; }
      .request-item .method.post { color: #f0883e; }
      .request-item .method.put { color: #58a6ff; }
      .request-item .method.delete { color: #da3633; }
      .request-item .status {
        min-width: 30px;
        text-align: center;
        font-size: 10px;
        font-weight: 600;
      }
      .status.s2xx { color: #3fb950; }
      .status.s3xx { color: #d29922; }
      .status.s4xx { color: #da3633; }
      .status.s5xx { color: #f85149; }
      .request-item .url {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: #8b949e;
        font-size: 11px;
      }
      .request-item .type-badge {
        font-size: 9px;
        padding: 1px 5px;
        border-radius: 3px;
        background: #21262d;
        color: #8b949e;
      }
      .request-item .size {
        color: #484f58;
        font-size: 10px;
        min-width: 50px;
        text-align: right;
      }
      .request-detail {
        display: none;
        flex-direction: column;
        height: 100%;
      }
      .request-detail.visible { display: flex; }
      .detail-header {
        padding: 10px 12px;
        background: #161b22;
        border-bottom: 1px solid #30363d;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .detail-header .back-btn {
        background: none;
        border: none;
        color: #f0883e;
        cursor: pointer;
        font-size: 14px;
        padding: 0 4px;
        font-family: inherit;
      }
      .detail-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px;
      }
      .detail-section {
        margin-bottom: 12px;
      }
      .detail-section h4 {
        color: #f0883e;
        font-size: 11px;
        margin: 0 0 6px 0;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .detail-kv {
        display: grid;
        grid-template-columns: minmax(120px, auto) 1fr;
        gap: 2px 8px;
        font-size: 11px;
      }
      .detail-kv .key { color: #58a6ff; }
      .detail-kv .val { color: #c9d1d9; word-break: break-all; }
      pre.detail-pre {
        background: #161b22;
        border: 1px solid #21262d;
        border-radius: 4px;
        padding: 8px;
        overflow-x: auto;
        font-size: 11px;
        white-space: pre-wrap;
        word-break: break-all;
        margin: 0;
        color: #c9d1d9;
      }
      .console-entry {
        padding: 4px 12px;
        border-bottom: 1px solid #21262d;
        font-size: 11px;
        display: flex;
        gap: 8px;
        align-items: flex-start;
      }
      .console-entry .level {
        min-width: 42px;
        font-weight: 600;
        font-size: 10px;
        padding-top: 1px;
      }
      .console-entry .level.log { color: #c9d1d9; }
      .console-entry .level.info { color: #58a6ff; }
      .console-entry .level.warn { color: #d29922; }
      .console-entry .level.error { color: #da3633; }
      .console-entry .level.debug { color: #8b949e; }
      .console-entry .msg {
        flex: 1;
        white-space: pre-wrap;
        word-break: break-all;
        line-height: 1.4;
      }
      .console-entry .ts {
        color: #484f58;
        font-size: 10px;
        white-space: nowrap;
      }
      .dom-section {
        padding: 12px;
      }
      .dom-section h4 {
        color: #f0883e;
        font-size: 11px;
        margin: 0 0 8px 0;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .dom-stat {
        display: flex;
        justify-content: space-between;
        padding: 3px 0;
        border-bottom: 1px solid #21262d;
        font-size: 11px;
      }
      .dom-stat .label { color: #8b949e; }
      .dom-stat .value { color: #58a6ff; font-weight: 600; }
      .scrape-list {
        padding: 8px 12px;
      }
      .scrape-item {
        background: #161b22;
        border: 1px solid #21262d;
        border-radius: 4px;
        padding: 6px 10px;
        margin-bottom: 6px;
        cursor: pointer;
      }
      .scrape-item:hover { border-color: #f0883e; }
      .scrape-item .tag { color: #f0883e; font-weight: 600; }
      .scrape-item .sel { color: #8b949e; font-size: 10px; }
      .scrape-item .preview {
        color: #484f58;
        font-size: 10px;
        margin-top: 2px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cookie-item {
        padding: 6px 12px;
        border-bottom: 1px solid #21262d;
        font-size: 11px;
      }
      .cookie-item .name { color: #f0883e; font-weight: 600; }
      .cookie-item .val { color: #c9d1d9; word-break: break-all; margin-top: 2px; }
      .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        height: 200px;
        color: #484f58;
        gap: 8px;
      }
      .copy-btn {
        background: #21262d;
        border: 1px solid #30363d;
        color: #8b949e;
        padding: 2px 6px;
        border-radius: 3px;
        cursor: pointer;
        font-size: 10px;
        font-family: inherit;
      }
      .copy-btn:hover { color: #c9d1d9; }
      .summary-bar {
        padding: 6px 12px;
        background: #161b22;
        border-top: 1px solid #30363d;
        font-size: 10px;
        color: #484f58;
        display: flex;
        justify-content: space-between;
        flex-shrink: 0;
      }
      .bridge-btn {
        background: #238636;
        border: 1px solid #2ea043;
        color: #fff;
        padding: 4px 10px;
        border-radius: 4px;
        cursor: pointer;
        font-family: inherit;
        font-size: 11px;
        white-space: nowrap;
        font-weight: 600;
      }
      .bridge-btn:hover { background: #2ea043; }
      .bridge-btn.connected {
        background: #21262d;
        border-color: #3fb950;
        color: #3fb950;
      }
      .bridge-bar {
        padding: 6px 12px;
        background: #0d2818;
        border-bottom: 1px solid #238636;
        font-size: 11px;
        color: #3fb950;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .bridge-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #3fb950;
        animation: pulse 2s infinite;
      }
      @keyframes pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.4; }
      }
      .bridge-disconnect {
        margin-left: auto;
        background: none;
        border: 1px solid #30363d;
        color: #8b949e;
        padding: 2px 8px;
        border-radius: 3px;
        cursor: pointer;
        font-family: inherit;
        font-size: 10px;
      }
      .bridge-disconnect:hover { color: #da3633; border-color: #da3633; }
      .bridge-error {
        background: #3d1114;
        border-bottom-color: #da3633;
        color: #f85149;
      }
      .bridge-error .bridge-dot { background: #da3633; animation: none; }
    `;
    shadow.appendChild(style);

    const container = buildPanelDOM();
    shadow.appendChild(container);

    document.documentElement.appendChild(panelFrame);

    // Wire up everything inside shadow DOM
    initPanel(shadow, container);
  }

  function initPanel(shadow, container) {
    let capturing = false;
    let pollInterval = null;
    let activeTypeFilter = "all";
    let activeLevelFilter = "all";
    let selectedRequest = null;

    // Close
    shadow.getElementById("close-panel").addEventListener("click", () => togglePanel(false, container));

    // Export Orders button (Whatnot only)
    const exportOrdersBtn = shadow.getElementById("export-orders-btn");
    if (exportOrdersBtn) {
      exportOrdersBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "EXPORT_ORDERS" });
      });
    }

    // Tabs
    shadow.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        shadow.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
        shadow.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        tab.classList.add("active");
        shadow.getElementById("panel-" + tab.dataset.tab).classList.add("active");
      });
    });

    // Network capture
    const captureBtn = shadow.getElementById("capture-btn");
    captureBtn.addEventListener("click", () => {
      if (!capturing) {
        chrome.runtime.sendMessage({ type: "START_CAPTURE" });
        captureBtn.textContent = "Stop Capture";
        captureBtn.classList.add("active-capture");
        capturing = true;
        pollInterval = setInterval(() => refreshNetwork(shadow), 1000);
      } else {
        chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
        captureBtn.textContent = "Start Capture";
        captureBtn.classList.remove("active-capture");
        capturing = false;
        clearInterval(pollInterval);
      }
    });

    shadow.getElementById("clear-net").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "CLEAR_REQUESTS" });
      const list = shadow.getElementById("request-list");
      while (list.firstChild) list.removeChild(list.firstChild);
      shadow.getElementById("net-count").style.display = "none";
    });

    // Network filter
    shadow.getElementById("net-filter").addEventListener("input", () => refreshNetwork(shadow));

    // Type filter pills
    shadow.getElementById("type-filters").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      shadow.querySelectorAll("#type-filters .pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      activeTypeFilter = pill.dataset.type;
      refreshNetwork(shadow);
    });

    // Request detail
    shadow.getElementById("detail-back").addEventListener("click", () => {
      shadow.getElementById("request-detail").classList.remove("visible");
      shadow.getElementById("request-list").style.display = "";
      shadow.querySelector("#panel-network .toolbar").style.display = "";
      shadow.querySelector("#panel-network .filter-pills").style.display = "";
    });

    shadow.getElementById("copy-curl").addEventListener("click", () => {
      if (!selectedRequest) return;
      const curl = buildCurl(selectedRequest);
      navigator.clipboard.writeText(curl);
      shadow.getElementById("copy-curl").textContent = "Copied!";
      setTimeout(() => (shadow.getElementById("copy-curl").textContent = "Copy cURL"), 1500);
    });

    // Console
    shadow.getElementById("clear-console").addEventListener("click", () => {
      consoleLogs.length = 0;
      const list = shadow.getElementById("console-list");
      while (list.firstChild) list.removeChild(list.firstChild);
      shadow.getElementById("console-count").style.display = "none";
    });

    shadow.getElementById("console-filter").addEventListener("input", () => refreshConsole(shadow));

    shadow.getElementById("level-filters").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      shadow.querySelectorAll("#level-filters .pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      activeLevelFilter = pill.dataset.level;
      refreshConsole(shadow);
    });

    // DOM scan
    shadow.getElementById("scan-dom").addEventListener("click", () => scanDOM(shadow));
    shadow.getElementById("copy-selectors").addEventListener("click", () => {
      const results = shadow.getElementById("dom-results");
      const selectors = [];
      results.querySelectorAll(".scrape-item").forEach((item) => {
        const sel = item.querySelector(".sel");
        if (sel) selectors.push(sel.textContent);
      });
      navigator.clipboard.writeText(selectors.join("\n"));
    });

    // Cookies
    shadow.getElementById("refresh-cookies").addEventListener("click", () => refreshCookies(shadow));
    shadow.getElementById("copy-cookies").addEventListener("click", () => {
      navigator.clipboard.writeText(document.cookie);
    });

    // Page info
    shadow.getElementById("refresh-info").addEventListener("click", () => refreshPageInfo(shadow));

    // Bridge connection
    let bridgeConnected = false;
    const bridgeBtn = shadow.getElementById("bridge-btn");
    const bridgeBar = shadow.getElementById("bridge-bar");
    const bridgeStatusText = shadow.getElementById("bridge-status-text");

    bridgeBtn.addEventListener("click", () => {
      if (bridgeConnected) return;
      bridgeBtn.textContent = "Connecting...";
      chrome.runtime.sendMessage({ type: "CONNECT_BRIDGE" }, (resp) => {
        if (resp && resp.ok) {
          bridgeConnected = true;
          bridgeBtn.textContent = "Live";
          bridgeBtn.classList.add("connected");
          bridgeBar.style.display = "flex";
          bridgeBar.classList.remove("bridge-error");
          bridgeStatusText.textContent = "Streaming to Claude Code (every 3s)";
        } else {
          bridgeBtn.textContent = "Connect to Claude Code";
          bridgeBar.style.display = "flex";
          bridgeBar.classList.add("bridge-error");
          bridgeStatusText.textContent = resp?.error || "Failed to connect";
          setTimeout(() => {
            if (!bridgeConnected) bridgeBar.style.display = "none";
          }, 5000);
        }
      });
    });

    shadow.getElementById("bridge-disconnect").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "DISCONNECT_BRIDGE" });
      bridgeConnected = false;
      bridgeBtn.textContent = "Connect to Claude Code";
      bridgeBtn.classList.remove("connected");
      bridgeBar.style.display = "none";
    });

    // Check initial bridge status
    chrome.runtime.sendMessage({ type: "GET_BRIDGE_STATUS" }, (resp) => {
      if (resp && resp.connected) {
        bridgeConnected = true;
        bridgeBtn.textContent = "Live";
        bridgeBtn.classList.add("connected");
        bridgeBar.style.display = "flex";
        bridgeStatusText.textContent = "Streaming to Claude Code (every 3s)";
      }
    });

    // Initial loads
    refreshConsole(shadow);
    refreshCookies(shadow);
    refreshPageInfo(shadow);

    // Console auto-refresh
    setInterval(() => {
      if (shadow.getElementById("panel-console").classList.contains("active")) {
        refreshConsole(shadow);
      }
    }, 2000);

    // --- Render functions using safe DOM methods ---

    function refreshNetwork(shadow) {
      chrome.runtime.sendMessage({ type: "GET_REQUESTS" }, (resp) => {
        if (!resp) return;
        let reqs = resp.requests || [];
        const filter = shadow.getElementById("net-filter").value.toLowerCase();

        if (filter) reqs = reqs.filter((r) => r.url.toLowerCase().includes(filter));
        if (activeTypeFilter !== "all") reqs = reqs.filter((r) => r.type === activeTypeFilter);

        const list = shadow.getElementById("request-list");
        while (list.firstChild) list.removeChild(list.firstChild);

        reqs.forEach((r, i) => {
          const item = createEl("div", { class: "request-item", "data-idx": String(i) });
          item.appendChild(textSpan("method " + r.method.toLowerCase(), r.method));
          item.appendChild(textSpan("status " + statusClass(r.status), r.status ? String(r.status) : "..."));
          const urlSpan = textSpan("url", shortenUrl(r.url));
          urlSpan.title = r.url;
          item.appendChild(urlSpan);
          item.appendChild(textSpan("type-badge", r.type));
          item.appendChild(textSpan("size", formatSize(r.size)));
          item.addEventListener("click", () => showRequestDetail(shadow, r));
          list.appendChild(item);
        });

        const badge = shadow.getElementById("net-count");
        badge.textContent = String(reqs.length);
        badge.style.display = reqs.length ? "" : "none";

        shadow.getElementById("summary-left").textContent = reqs.length + " requests";
        const totalSize = reqs.reduce((s, r) => s + (r.size || 0), 0);
        shadow.getElementById("summary-right").textContent = formatSize(totalSize) + " transferred";
      });
    }

    function showRequestDetail(shadow, req) {
      selectedRequest = req;
      shadow.getElementById("request-list").style.display = "none";
      shadow.querySelector("#panel-network .toolbar").style.display = "none";
      shadow.querySelector("#panel-network .filter-pills").style.display = "none";
      shadow.getElementById("request-detail").classList.add("visible");
      shadow.getElementById("detail-title").textContent = req.url;

      const body = shadow.getElementById("detail-body");
      while (body.firstChild) body.removeChild(body.firstChild);

      // General section
      const generalSection = createEl("div", { class: "detail-section" });
      generalSection.appendChild(createEl("h4", {}, "General"));
      const generalKv = createEl("div", { class: "detail-kv" });
      const generalPairs = [
        ["URL", req.url],
        ["Method", req.method],
        ["Status", (req.status || "pending") + " " + (req.statusText || "")],
        ["Type", req.type],
        ["MIME", req.mimeType || "-"],
        ["Size", formatSize(req.size)],
      ];
      generalPairs.forEach(([k, v]) => {
        generalKv.appendChild(textSpan("key", k));
        generalKv.appendChild(textSpan("val", v));
      });
      generalSection.appendChild(generalKv);
      body.appendChild(generalSection);

      // Request headers
      if (req.headers && Object.keys(req.headers).length) {
        const section = createEl("div", { class: "detail-section" });
        section.appendChild(createEl("h4", {}, "Request Headers"));
        const kv = createEl("div", { class: "detail-kv" });
        for (const [k, v] of Object.entries(req.headers)) {
          kv.appendChild(textSpan("key", k));
          kv.appendChild(textSpan("val", v));
        }
        section.appendChild(kv);
        body.appendChild(section);
      }

      // Response headers
      if (req.responseHeaders && Object.keys(req.responseHeaders).length) {
        const section = createEl("div", { class: "detail-section" });
        section.appendChild(createEl("h4", {}, "Response Headers"));
        const kv = createEl("div", { class: "detail-kv" });
        for (const [k, v] of Object.entries(req.responseHeaders)) {
          kv.appendChild(textSpan("key", k));
          kv.appendChild(textSpan("val", v));
        }
        section.appendChild(kv);
        body.appendChild(section);
      }

      // Request body
      if (req.postData) {
        const section = createEl("div", { class: "detail-section" });
        section.appendChild(createEl("h4", {}, "Request Body"));
        const pre = createEl("pre", { class: "detail-pre" });
        try {
          const parsed = JSON.parse(req.postData);
          pre.textContent = JSON.stringify(parsed, null, 2);
        } catch {
          pre.textContent = req.postData;
        }
        section.appendChild(pre);
        body.appendChild(section);
      }
    }

    function refreshConsole(shadow) {
      let logs = [...consoleLogs];
      const filter = shadow.getElementById("console-filter").value.toLowerCase();

      if (filter) logs = logs.filter((l) => l.message.toLowerCase().includes(filter));
      if (activeLevelFilter !== "all") logs = logs.filter((l) => l.type === activeLevelFilter);

      const list = shadow.getElementById("console-list");
      while (list.firstChild) list.removeChild(list.firstChild);

      logs.forEach((l) => {
        const entry = createEl("div", { class: "console-entry" });
        entry.appendChild(textSpan("level " + l.type, l.type.toUpperCase()));
        entry.appendChild(textSpan("msg", l.message));
        entry.appendChild(textSpan("ts", new Date(l.timestamp).toLocaleTimeString()));
        list.appendChild(entry);
      });

      const errorCount = consoleLogs.filter((l) => l.type === "error").length;
      const badge = shadow.getElementById("console-count");
      badge.textContent = String(errorCount);
      badge.style.display = errorCount ? "" : "none";

      list.scrollTop = list.scrollHeight;
    }

    function scanDOM(shadow) {
      const results = shadow.getElementById("dom-results");
      while (results.firstChild) results.removeChild(results.firstChild);

      // Page stats
      const stats = {
        "Total Elements": document.querySelectorAll("*").length,
        "Links": document.querySelectorAll("a[href]").length,
        "Images": document.querySelectorAll("img").length,
        "Forms": document.querySelectorAll("form").length,
        "Inputs": document.querySelectorAll("input, textarea, select").length,
        "Tables": document.querySelectorAll("table").length,
        "Lists": document.querySelectorAll("ul, ol").length,
        "Script Tags": document.querySelectorAll("script[src]").length,
        "Iframes": document.querySelectorAll("iframe").length,
        "Meta Tags": document.querySelectorAll("meta").length,
      };

      const statsSection = createEl("div", { class: "dom-section" });
      statsSection.appendChild(createEl("h4", {}, "Page Stats"));
      for (const [k, v] of Object.entries(stats)) {
        const row = createEl("div", { class: "dom-stat" });
        row.appendChild(textSpan("label", k));
        row.appendChild(textSpan("value", String(v)));
        statsSection.appendChild(row);
      }
      results.appendChild(statsSection);

      // JSON-LD Structured Data
      const jsonLd = document.querySelectorAll('script[type="application/ld+json"]');
      if (jsonLd.length) {
        const section = createEl("div", { class: "dom-section" });
        section.appendChild(createEl("h4", {}, "JSON-LD Structured Data (" + jsonLd.length + ")"));
        jsonLd.forEach((el) => {
          const pre = createEl("pre", { class: "detail-pre" });
          try {
            const data = JSON.parse(el.textContent);
            pre.textContent = JSON.stringify(data, null, 2);
          } catch {
            pre.textContent = (el.textContent || "").slice(0, 500);
          }
          section.appendChild(pre);
        });
        results.appendChild(section);
      }

      // Data attributes
      const dataEls = document.querySelectorAll("[data-id], [data-price], [data-name], [data-product], [data-item], [data-sku], [data-category]");
      if (dataEls.length) {
        const section = createEl("div", { class: "dom-section" });
        section.appendChild(createEl("h4", {}, "Elements with Data Attributes (" + Math.min(dataEls.length, 20) + ")"));
        const scrapeList = createEl("div", { class: "scrape-list" });
        [...dataEls].slice(0, 20).forEach((el) => {
          const attrs = [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name + '="' + a.value + '"');
          const item = createEl("div", { class: "scrape-item" });
          item.appendChild(textSpan("tag", "<" + el.tagName.toLowerCase() + ">"));
          const selDiv = createEl("div", { class: "sel" }, attrs.join(" "));
          item.appendChild(selDiv);
          const previewDiv = createEl("div", { class: "preview" }, (el.textContent || "").trim().slice(0, 100));
          item.appendChild(previewDiv);
          item.addEventListener("click", () => {
            navigator.clipboard.writeText(selDiv.textContent);
            item.style.borderColor = "#3fb950";
            setTimeout(() => (item.style.borderColor = ""), 1000);
          });
          scrapeList.appendChild(item);
        });
        section.appendChild(scrapeList);
        results.appendChild(section);
      }

      // Scrapeable patterns
      const patterns = [
        { name: "API-like Links", selector: 'a[href*="/api/"], a[href*="api."], a[href*="/v1/"], a[href*="/v2/"]', key: "href" },
        { name: "Data Tables", selector: "table", key: null },
        { name: "Repeating Lists (ul > li)", selector: "ul", key: null },
        { name: "Product-like Cards", selector: '[class*="product"], [class*="card"], [class*="item"], [class*="listing"]', key: null },
      ];

      patterns.forEach((p) => {
        const els = document.querySelectorAll(p.selector);
        if (els.length === 0) return;
        const section = createEl("div", { class: "dom-section" });
        section.appendChild(createEl("h4", {}, p.name + " (" + els.length + ")"));
        const scrapeList = createEl("div", { class: "scrape-list" });
        [...els].slice(0, 10).forEach((el) => {
          const selector = getUniqueSelector(el);
          const preview = p.key ? el.getAttribute(p.key) : (el.textContent || "").trim().slice(0, 100);
          const item = createEl("div", { class: "scrape-item" });
          item.appendChild(textSpan("tag", "<" + el.tagName.toLowerCase() + ">"));
          const selDiv = createEl("div", { class: "sel" }, selector);
          item.appendChild(selDiv);
          item.appendChild(createEl("div", { class: "preview" }, preview || ""));
          item.addEventListener("click", () => {
            navigator.clipboard.writeText(selector);
            item.style.borderColor = "#3fb950";
            setTimeout(() => (item.style.borderColor = ""), 1000);
          });
          scrapeList.appendChild(item);
        });
        section.appendChild(scrapeList);
        results.appendChild(section);
      });
    }

    function refreshCookies(shadow) {
      const cookies = document.cookie.split(";").filter((c) => c.trim());
      const list = shadow.getElementById("cookie-list");
      while (list.firstChild) list.removeChild(list.firstChild);

      if (!cookies.length || (cookies.length === 1 && !cookies[0].trim())) {
        list.appendChild(createEl("div", { class: "empty-state" }, "No cookies found"));
        return;
      }
      cookies.forEach((c) => {
        const [name, ...rest] = c.split("=");
        const item = createEl("div", { class: "cookie-item" });
        item.appendChild(createEl("div", { class: "name" }, name.trim()));
        item.appendChild(createEl("div", { class: "val" }, rest.join("=").trim()));
        list.appendChild(item);
      });
    }

    function refreshPageInfo(shadow) {
      const info = shadow.getElementById("page-info");
      while (info.firstChild) info.removeChild(info.firstChild);

      const meta = {};
      document.querySelectorAll("meta").forEach((m) => {
        const key = m.getAttribute("name") || m.getAttribute("property") || m.getAttribute("http-equiv");
        if (key) meta[key] = m.getAttribute("content") || "";
      });

      // Page section
      const pageSection = createEl("div", { class: "detail-section" });
      pageSection.appendChild(createEl("h4", {}, "Page"));
      const pageKv = createEl("div", { class: "detail-kv" });
      const pagePairs = [
        ["Title", document.title],
        ["URL", location.href],
        ["Domain", location.hostname],
        ["Protocol", location.protocol],
        ["Charset", document.characterSet],
        ["DOCTYPE", document.doctype ? document.doctype.name : "none"],
      ];
      pagePairs.forEach(([k, v]) => {
        pageKv.appendChild(textSpan("key", k));
        pageKv.appendChild(textSpan("val", v));
      });
      pageSection.appendChild(pageKv);
      info.appendChild(pageSection);

      // Meta tags
      if (Object.keys(meta).length) {
        const metaSection = createEl("div", { class: "detail-section" });
        metaSection.appendChild(createEl("h4", {}, "Meta Tags"));
        const metaKv = createEl("div", { class: "detail-kv" });
        for (const [k, v] of Object.entries(meta)) {
          metaKv.appendChild(textSpan("key", k));
          metaKv.appendChild(textSpan("val", v));
        }
        metaSection.appendChild(metaKv);
        info.appendChild(metaSection);
      }

      // Detect technologies
      const techs = [];
      if (window.React || document.querySelector("[data-reactroot]")) techs.push("React");
      if (window.__NEXT_DATA__) techs.push("Next.js");
      if (window.__NUXT__) techs.push("Nuxt.js");
      if (window.angular || document.querySelector("[ng-app], [ng-controller]")) techs.push("Angular");
      if (window.Vue || document.querySelector("[data-v-]")) techs.push("Vue.js");
      if (window.jQuery || (window.$ && window.$.fn && window.$.fn.jquery)) techs.push("jQuery");
      if (document.querySelector("[data-shopify]") || window.Shopify) techs.push("Shopify");
      if (window.wp || document.querySelector('link[href*="wp-content"]')) techs.push("WordPress");
      if (window.gtag || window.ga) techs.push("Google Analytics");
      if (window.fbq) techs.push("Facebook Pixel");

      if (techs.length) {
        const techSection = createEl("div", { class: "detail-section" });
        techSection.appendChild(createEl("h4", {}, "Detected Technologies"));
        const techKv = createEl("div", { class: "detail-kv" });
        techs.forEach((t) => {
          techKv.appendChild(textSpan("key", t));
          techKv.appendChild(textSpan("val", "Detected"));
        });
        techSection.appendChild(techKv);
        info.appendChild(techSection);
      }
    }
  }

  function togglePanel(forceState, container) {
    if (!panelFrame) createPanel();
    const cont = container || panelFrame.shadowRoot.querySelector(".panel-container");
    if (forceState !== undefined) {
      isOpen = forceState;
    } else {
      isOpen = !isOpen;
    }
    if (isOpen) {
      cont.classList.add("open");
      document.documentElement.style.marginRight = "520px";
      document.documentElement.style.transition = "margin-right 0.25s cubic-bezier(0.4, 0, 0.2, 1)";
    } else {
      cont.classList.remove("open");
      document.documentElement.style.marginRight = "";
    }
  }

  // Listen for toggle messages
  // Collect a snapshot of the current page state
  function collectSnapshot() {
    const snapshot = {
      url: location.href,
      title: document.title,
      domain: location.hostname,
      timestamp: new Date().toISOString(),
      console: [...consoleLogs],
      cookies: document.cookie.split(";").filter((c) => c.trim()).map((c) => {
        const [name, ...rest] = c.split("=");
        return { name: name.trim(), value: rest.join("=").trim() };
      }),
      pageInfo: {
        title: document.title,
        url: location.href,
        domain: location.hostname,
        protocol: location.protocol,
        charset: document.characterSet,
      },
      dom: {
        totalElements: document.querySelectorAll("*").length,
        links: document.querySelectorAll("a[href]").length,
        images: document.querySelectorAll("img").length,
        forms: document.querySelectorAll("form").length,
        inputs: document.querySelectorAll("input, textarea, select").length,
        tables: document.querySelectorAll("table").length,
        scripts: document.querySelectorAll("script[src]").length,
        iframes: document.querySelectorAll("iframe").length,
      },
    };

    // JSON-LD structured data
    const jsonLd = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
      try { jsonLd.push(JSON.parse(el.textContent)); } catch { /* skip */ }
    });
    if (jsonLd.length) snapshot.dom.jsonLd = jsonLd;

    // Meta tags
    const meta = {};
    document.querySelectorAll("meta").forEach((m) => {
      const key = m.getAttribute("name") || m.getAttribute("property") || m.getAttribute("http-equiv");
      if (key) meta[key] = m.getAttribute("content") || "";
    });
    if (Object.keys(meta).length) snapshot.pageInfo.meta = meta;

    // Technology detection
    const techs = [];
    if (window.React || document.querySelector("[data-reactroot]")) techs.push("React");
    if (window.__NEXT_DATA__) techs.push("Next.js");
    if (window.__NUXT__) techs.push("Nuxt.js");
    if (window.angular || document.querySelector("[ng-app], [ng-controller]")) techs.push("Angular");
    if (window.Vue || document.querySelector("[data-v-]")) techs.push("Vue.js");
    if (window.jQuery || (window.$ && window.$.fn && window.$.fn.jquery)) techs.push("jQuery");
    if (document.querySelector("[data-shopify]") || window.Shopify) techs.push("Shopify");
    if (window.wp || document.querySelector('link[href*="wp-content"]')) techs.push("WordPress");
    if (techs.length) snapshot.pageInfo.technologies = techs;

    return snapshot;
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "TOGGLE_PANEL") {
      if (!panelFrame) createPanel();
      togglePanel();
    }

    if (message.type === "COLLECT_SNAPSHOT") {
      const snapshot = collectSnapshot();
      // Send to background to merge with network data and forward to bridge
      chrome.runtime.sendMessage({ type: "SEND_SNAPSHOT", data: snapshot });
    }

    if (message.type === "BRIDGE_DISCONNECTED") {
      // Update UI if panel exists
      if (panelFrame) {
        const shadow = panelFrame.shadowRoot;
        const btn = shadow.getElementById("bridge-btn");
        const bar = shadow.getElementById("bridge-bar");
        const text = shadow.getElementById("bridge-status-text");
        if (btn) {
          btn.textContent = "Connect to Claude Code";
          btn.classList.remove("connected");
        }
        if (bar) {
          bar.style.display = "flex";
          bar.classList.add("bridge-error");
        }
        if (text) {
          text.textContent = message.reason || "Disconnected";
        }
      }
    }
  });

  // ESC to close
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) {
      togglePanel(false);
    }
  });
})();
