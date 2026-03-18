// Track which tabs have the debugger attached
const debuggerTabs = new Map();
// Store captured network requests per tab
const networkRequests = new Map();
// Track bridge connections per tab
const bridgeConnections = new Map();
// Track last sent request count to detect new requests
const lastSentCounts = new Map();

const BRIDGE_URL = "http://127.0.0.1:9877";

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
    }, 200);
  }
});

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;

  if (message.type === "START_CAPTURE") {
    startCapture(tabId).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "STOP_CAPTURE") {
    stopCapture(tabId).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "GET_REQUESTS") {
    sendResponse({ requests: networkRequests.get(tabId) || [] });
    return true;
  }

  if (message.type === "CLEAR_REQUESTS") {
    networkRequests.set(tabId, []);
    lastSentCounts.set(tabId, 0);
    sendResponse({ ok: true });
    return true;
  }

  // Bridge connection
  if (message.type === "CONNECT_BRIDGE") {
    connectBridge(tabId)
      .then((result) => sendResponse(result))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (message.type === "DISCONNECT_BRIDGE") {
    disconnectBridge(tabId);
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === "GET_BRIDGE_STATUS") {
    sendResponse({ connected: bridgeConnections.has(tabId) });
    return true;
  }

  // Export Whatnot orders
  if (message.type === "EXPORT_ORDERS") {
    chrome.scripting.executeScript({
      target: { tabId: tabId },
      files: ["whatnot-orders.js"],
    }).then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  // Receive snapshot data from content script to send to bridge
  if (message.type === "SEND_SNAPSHOT") {
    sendToBridge(tabId, message.data)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
});

async function connectBridge(tabId) {
  // Check if bridge server is running
  try {
    const resp = await fetch(BRIDGE_URL + "/health");
    const data = await resp.json();
    if (data.status !== "ok") throw new Error("Bridge not healthy");
  } catch {
    return {
      ok: false,
      error:
        "Bridge server not running. Start it with: node bridge.js",
    };
  }

  // Start capture if not already running
  await startCapture(tabId);

  // Set up polling interval
  const intervalId = setInterval(() => {
    pollAndSend(tabId);
  }, 3000); // Every 3 seconds

  bridgeConnections.set(tabId, { intervalId });
  lastSentCounts.set(tabId, 0);

  // Send initial snapshot immediately
  chrome.tabs.sendMessage(tabId, { type: "COLLECT_SNAPSHOT" });

  return { ok: true };
}

function disconnectBridge(tabId) {
  const conn = bridgeConnections.get(tabId);
  if (conn) {
    clearInterval(conn.intervalId);
    bridgeConnections.delete(tabId);
  }
}

function pollAndSend(tabId) {
  // Ask content script to collect and send a snapshot
  chrome.tabs.sendMessage(tabId, { type: "COLLECT_SNAPSHOT" }).catch(() => {
    // Tab might be closed
    disconnectBridge(tabId);
  });
}

async function sendToBridge(tabId, snapshotData) {
  // Add network requests from background (debugger API data)
  const reqs = networkRequests.get(tabId) || [];
  const lastCount = lastSentCounts.get(tabId) || 0;

  // Mark new requests
  const enrichedReqs = reqs.map((r, i) => ({
    ...r,
    _new: i >= lastCount,
  }));

  snapshotData.network = enrichedReqs;
  lastSentCounts.set(tabId, reqs.length);

  try {
    await fetch(BRIDGE_URL + "/snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshotData),
    });
  } catch (e) {
    console.error("Failed to send to bridge:", e);
    // Disconnect if bridge is down
    disconnectBridge(tabId);
    chrome.tabs.sendMessage(tabId, {
      type: "BRIDGE_DISCONNECTED",
      reason: "Bridge server stopped",
    });
  }
}

async function startCapture(tabId) {
  if (debuggerTabs.has(tabId)) return;

  networkRequests.set(tabId, []);

  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    debuggerTabs.set(tabId, true);
    await chrome.debugger.sendCommand({ tabId }, "Network.enable", {});
  } catch (e) {
    console.error("Failed to attach debugger:", e);
  }
}

async function stopCapture(tabId) {
  if (!debuggerTabs.has(tabId)) return;

  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // already detached
  }
  debuggerTabs.delete(tabId);
}

// Capture network events
chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (!networkRequests.has(tabId)) return;

  if (method === "Network.requestWillBeSent") {
    const req = {
      id: params.requestId,
      url: params.request.url,
      method: params.request.method,
      type: params.type || "Other",
      headers: params.request.headers,
      postData: params.request.postData || null,
      timestamp: Date.now(),
      status: null,
      statusText: null,
      responseHeaders: null,
      mimeType: null,
      size: null,
    };
    networkRequests.get(tabId).push(req);
  }

  if (method === "Network.responseReceived") {
    const reqs = networkRequests.get(tabId);
    const req = reqs?.find((r) => r.id === params.requestId);
    if (req) {
      req.status = params.response.status;
      req.statusText = params.response.statusText;
      req.responseHeaders = params.response.headers;
      req.mimeType = params.response.mimeType;
    }
  }

  if (method === "Network.loadingFinished") {
    const reqs = networkRequests.get(tabId);
    const req = reqs?.find((r) => r.id === params.requestId);
    if (req) {
      req.size = params.encodedDataLength;
    }
  }
});

// Clean up when debugger detaches
chrome.debugger.onDetach.addListener((source) => {
  debuggerTabs.delete(source.tabId);
});

// Clean up when tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  disconnectBridge(tabId);
  stopCapture(tabId);
  networkRequests.delete(tabId);
});
