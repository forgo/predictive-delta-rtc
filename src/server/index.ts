/**
 * Combined HTTP + WebSocket server for the Predictive Delta RTC demo.
 *
 * Serves the dashboard UI from `public/` and exposes a WebSocket API that
 * streams scenario benchmarks to connected clients in real time.
 *
 * Start with: `npm run dev` (or `npx tsx src/server/index.ts`)
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';

import {
  RawJsonTransport,
  GzipTransport,
  JsonPatchTransport,
  PredictiveDeltaTransport,
} from '../transports/index.js';
import { getAllScenarios } from '../scenarios/index.js';
import type { TransportCodec, Scenario } from '../core/types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PORT = 3000;
const TICK_INTERVAL_MS = 50;

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', '..', 'public');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------------------------------------------------------------------------
// Transport helpers
// ---------------------------------------------------------------------------

function createTransports(): TransportCodec[] {
  return [
    new RawJsonTransport(),
    new GzipTransport(),
    new JsonPatchTransport(),
    new PredictiveDeltaTransport(),
  ];
}

const TRANSPORT_KEYS: Record<string, string> = {
  RawJSON: 'raw',
  Gzip: 'gzip',
  JSONPatch: 'jsonPatch',
  PredictiveDelta: 'predictiveDelta',
};

// ---------------------------------------------------------------------------
// Static file server
// ---------------------------------------------------------------------------

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let urlPath = req.url ?? '/';

  // Strip query string
  const qIdx = urlPath.indexOf('?');
  if (qIdx !== -1) urlPath = urlPath.slice(0, qIdx);

  // Default to index.html
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = join(PUBLIC_DIR, urlPath);

  // Prevent directory traversal
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  try {
    const data = await readFile(filePath);
    const ext = extname(filePath);
    const contentType = CONTENT_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
}

// ---------------------------------------------------------------------------
// Per-client state
// ---------------------------------------------------------------------------

interface ClientState {
  timer: ReturnType<typeof setTimeout> | null;
  aborted: boolean;
}

const clients = new Map<WebSocket, ClientState>();

function getClientState(ws: WebSocket): ClientState {
  let state = clients.get(ws);
  if (!state) {
    state = { timer: null, aborted: false };
    clients.set(ws, state);
  }
  return state;
}

function cleanupClient(ws: WebSocket): void {
  const state = clients.get(ws);
  if (state) {
    state.aborted = true;
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }
  clients.delete(ws);
}

// ---------------------------------------------------------------------------
// Scenario runner
// ---------------------------------------------------------------------------

function findScenario(slug: string): Scenario | undefined {
  return getAllScenarios().find((s) => s.name === slug);
}

async function runScenarioForClient(ws: WebSocket, scenario: Scenario): Promise<void> {
  const state = getClientState(ws);

  // Abort any existing run
  state.aborted = true;
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }

  // Fresh state for new run
  state.aborted = false;

  const transports = createTransports();

  // Collect messages from the generator
  const messages: Record<string, unknown>[] = [];
  for (const msg of scenario.generate()) {
    messages.push(msg.data);
  }

  console.log(`  Scenario "${scenario.name}" started (${messages.length} messages)`);

  let seq = 0;

  function tick(): void {
    if (state.aborted || ws.readyState !== ws.OPEN) return;

    if (seq >= messages.length) {
      // Build final summary
      const summary: Record<string, unknown> = {};
      // Get raw bytes for compression ratio calculation
      const rawTransport = transports.find(t => t.name === 'RawJSON');
      const rawTotalBytes = rawTransport ? rawTransport.getMetrics().totalBytesOut : 1;
      for (const t of transports) {
        const m = t.getMetrics();
        const key = TRANSPORT_KEYS[t.name] ?? t.name;
        summary[key] = {
          transportName: m.transportName,
          messagesSent: m.messagesSent,
          totalBytes: m.totalBytesOut,
          avgBytesPerMessage: m.totalBytesOut / m.messagesSent,
          compressionRatio: rawTotalBytes / m.totalBytesOut,
          avgEncodingTimeUs:
            m.encodingTimeUs.reduce((a, b) => a + b, 0) / m.encodingTimeUs.length,
        };
      }

      const completeMsg = JSON.stringify({ type: 'complete', summary });
      if (ws.readyState === ws.OPEN) ws.send(completeMsg);
      console.log(`  Scenario "${scenario.name}" complete`);
      state.timer = null;
      return;
    }

    const message = messages[seq];

    // Encode with all transports and build per-transport metrics for this tick
    const metrics: Record<string, unknown> = {};
    for (const t of transports) {
      const m0 = t.getMetrics();
      const bytesBefore = m0.totalBytesOut;

      t.encode(message);

      const m1 = t.getMetrics();
      const key = TRANSPORT_KEYS[t.name] ?? t.name;
      const lastEncodingTime = m1.encodingTimeUs[m1.encodingTimeUs.length - 1] ?? 0;

      metrics[key] = {
        bytes: m1.totalBytesOut - bytesBefore,
        totalBytes: m1.totalBytesOut,
        encodingTimeUs: Math.round(lastEncodingTime * 10) / 10,
      };
    }

    seq++;

    const tickMsg = JSON.stringify({
      type: 'tick',
      seq,
      message,
      metrics,
      totalMessages: messages.length,
      scenarioName: scenario.name,
    });

    if (ws.readyState === ws.OPEN) ws.send(tickMsg);

    // Schedule next tick
    state.timer = setTimeout(tick, TICK_INTERVAL_MS);
  }

  // Start first tick
  state.timer = setTimeout(tick, 0);
}

// ---------------------------------------------------------------------------
// WebSocket message handler
// ---------------------------------------------------------------------------

function handleWsMessage(ws: WebSocket, raw: Buffer | string): void {
  let msg: { action?: string; scenario?: string };
  try {
    msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf-8'));
  } catch {
    ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
    return;
  }

  switch (msg.action) {
    case 'list': {
      const scenarios = getAllScenarios().map((s) => ({
        name: s.name,
        description: s.description,
        messageCount: s.messageCount,
      }));
      ws.send(JSON.stringify({ type: 'scenarios', scenarios }));
      break;
    }

    case 'start': {
      const scenarioSlug = msg.scenario;
      if (!scenarioSlug) {
        ws.send(JSON.stringify({ type: 'error', message: 'Missing "scenario" field' }));
        return;
      }
      const scenario = findScenario(scenarioSlug);
      if (!scenario) {
        ws.send(
          JSON.stringify({
            type: 'error',
            message: `Unknown scenario: "${scenarioSlug}"`,
          }),
        );
        return;
      }
      runScenarioForClient(ws, scenario);
      break;
    }

    case 'stop': {
      const state = getClientState(ws);
      state.aborted = true;
      if (state.timer !== null) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      ws.send(JSON.stringify({ type: 'stopped' }));
      console.log('  Scenario stopped by client');
      break;
    }

    default:
      ws.send(
        JSON.stringify({ type: 'error', message: `Unknown action: "${msg.action}"` }),
      );
  }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

const httpServer = createServer((req, res) => {
  handleHttpRequest(req, res).catch((err) => {
    console.error('HTTP error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal Server Error');
    }
  });
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
  const addr = req.socket.remoteAddress ?? 'unknown';
  console.log(`Client connected from ${addr}`);
  clients.set(ws, { timer: null, aborted: false });

  ws.on('message', (data) => handleWsMessage(ws, data as Buffer));

  ws.on('close', () => {
    console.log(`Client disconnected (${addr})`);
    cleanupClient(ws);
  });

  ws.on('error', (err) => {
    console.error(`WebSocket error (${addr}):`, err.message);
    cleanupClient(ws);
  });
});

httpServer.listen(PORT, () => {
  console.log('Predictive Delta RTC — Demo Server');
  console.log(`Listening on http://localhost:${PORT}`);
});
