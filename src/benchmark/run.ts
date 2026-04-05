/**
 * CLI benchmark runner for Predictive Delta RTC.
 *
 * Encodes every scenario through every transport, verifies lossless
 * round-trip correctness, and prints a formatted comparison report.
 *
 * Usage:
 *   npm run benchmark          # formatted markdown report
 *   npm run benchmark -- --json  # raw JSON (for tooling / visualization)
 */

import {
  RawJsonTransport,
  GzipTransport,
  JsonPatchTransport,
  PredictiveDeltaTransport,
} from '../transports/index.js';
import { getAllScenarios } from '../scenarios/index.js';
import type {
  TransportCodec,
  Scenario,
  ScenarioBenchmark,
  BenchmarkResult,
} from '../core/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format a number with commas for thousands separators. */
function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Format a float to 1 decimal place with commas. */
function fmtFloat(n: number, decimals = 1): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Format microseconds in a human-friendly way. */
function fmtTime(us: number): string {
  if (us < 1000) return `${fmtFloat(us)} \u00b5s`;
  if (us < 1_000_000) return `${fmtFloat(us / 1000)} ms`;
  return `${fmtFloat(us / 1_000_000)} s`;
}

/** Deep-equal comparison via canonical JSON. */
function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

/** Recursively sort object keys for deterministic comparison. */
function sortKeys(obj: unknown): unknown {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sortKeys);
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
    sorted[key] = sortKeys((obj as Record<string, unknown>)[key]);
  }
  return sorted;
}

/** Pad or truncate a string to fit a column width (right-aligned for numbers). */
function padRight(s: string, w: number): string {
  return s.length >= w ? s : s + ' '.repeat(w - s.length);
}
function padLeft(s: string, w: number): string {
  return s.length >= w ? s : ' '.repeat(w - s.length) + s;
}

/** Pretty display names for transport codecs. */
const DISPLAY_NAMES: Record<string, string> = {
  RawJSON: 'Raw JSON',
  Gzip: 'Gzip',
  JSONPatch: 'JSON Patch',
  PredictiveDelta: 'Predictive Delta',
};

function displayName(transport: TransportCodec): string {
  return DISPLAY_NAMES[transport.name] ?? transport.name;
}

// ---------------------------------------------------------------------------
// Core benchmark logic
// ---------------------------------------------------------------------------

function runScenario(
  scenario: Scenario,
  transports: TransportCodec[],
): ScenarioBenchmark {
  // Reset all transports
  for (const t of transports) t.reset();

  // Collect all messages up front so every transport sees the same sequence.
  const messages: Record<string, unknown>[] = [];
  for (const msg of scenario.generate()) {
    messages.push(msg.data);
  }

  // Create a parallel set of decoder transports for correctness verification.
  // Each decoder is a fresh instance that will consume encoded buffers in
  // lockstep, keeping its internal state (warmup counters, predictors) in sync.
  const decoderTransports = createTransports();
  const decoderByName = new Map(decoderTransports.map((t) => [t.name, t]));

  // Encode every message with every transport, verifying correctness in lockstep.
  for (let tIdx = 0; tIdx < transports.length; tIdx++) {
    const transport = transports[tIdx];
    const decoder = decoderByName.get(transport.name)!;

    for (let i = 0; i < messages.length; i++) {
      const encoded = transport.encode(messages[i]);
      const decoded = decoder.decode(encoded);

      if (!deepEqual(decoded, messages[i])) {
        console.error(
          `\nCORRECTNESS FAILURE: ${displayName(transport)}, ` +
            `scenario "${scenario.name}", message ${i + 1}`,
        );
        console.error('  Expected:', JSON.stringify(messages[i]));
        console.error('  Got:     ', JSON.stringify(decoded));
        process.exit(1);
      }
    }
  }

  // Gather metrics
  const rawTransport = transports.find((t) => t.name === 'RawJSON')!;
  const rawMetrics = rawTransport.getMetrics();
  const rawBaseline = rawMetrics.totalBytesOut;

  const results: BenchmarkResult[] = transports.map((t) => {
    const m = t.getMetrics();
    return {
      scenarioName: scenario.name,
      transportName: displayName(t),
      messageCount: m.messagesSent,
      totalBytes: m.totalBytesOut,
      avgBytesPerMessage: m.totalBytesOut / m.messagesSent,
      compressionRatio: rawBaseline / m.totalBytesOut,
      avgEncodingTimeUs:
        m.encodingTimeUs.reduce((a, b) => a + b, 0) / m.encodingTimeUs.length,
      timeline: m.bytesPerMessage,
    };
  });

  return {
    scenarioName: scenario.name,
    scenarioDescription: scenario.description,
    rawJsonBaseline: rawBaseline,
    results,
  };
}

function createTransports(): TransportCodec[] {
  return [
    new RawJsonTransport(),
    new GzipTransport(),
    new JsonPatchTransport(),
    new PredictiveDeltaTransport(),
  ];
}

// ---------------------------------------------------------------------------
// Markdown output
// ---------------------------------------------------------------------------

function printScenarioReport(bench: ScenarioBenchmark): void {
  // Title
  const titleName = bench.scenarioName
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  console.log(`\n## Scenario: ${titleName}`);
  console.log(`> ${bench.scenarioDescription}\n`);

  // Correctness confirmation
  const msgCount = bench.results[0]?.messageCount ?? 0;
  console.log(
    `Correctness: All ${fmtInt(msgCount)} messages decoded and verified across all transports.\n`,
  );

  // Column widths
  const colTransport = 20;
  const colTotalBytes = 13;
  const colAvgBytes = 15;
  const colRatio = 19;
  const colTime = 17;

  const header = [
    padRight('Transport', colTransport),
    padLeft('Total Bytes', colTotalBytes),
    padLeft('Avg Bytes/Msg', colAvgBytes),
    padLeft('Compression Ratio', colRatio),
    padLeft('Avg Encode Time', colTime),
  ].join(' | ');

  const separator = [
    '-'.repeat(colTransport),
    '-'.repeat(colTotalBytes),
    '-'.repeat(colAvgBytes),
    '-'.repeat(colRatio),
    '-'.repeat(colTime),
  ].join('-|-');

  console.log(`| ${header} |`);
  console.log(`|-${separator}-|`);

  for (const r of bench.results) {
    const row = [
      padRight(r.transportName, colTransport),
      padLeft(fmtInt(r.totalBytes), colTotalBytes),
      padLeft(fmtFloat(r.avgBytesPerMessage), colAvgBytes),
      padLeft(`${fmtFloat(r.compressionRatio, 2)}x`, colRatio),
      padLeft(fmtTime(r.avgEncodingTimeUs), colTime),
    ].join(' | ');
    console.log(`| ${row} |`);
  }

  // Winner (smallest total bytes, excluding Raw JSON)
  const nonRaw = bench.results.filter((r) => r.transportName !== 'Raw JSON');
  const winner = nonRaw.reduce((best, r) =>
    r.totalBytes < best.totalBytes ? r : best,
  );
  const reduction = (1 - winner.totalBytes / bench.rawJsonBaseline) * 100;
  console.log(
    `\nWinner: ${winner.transportName} (${fmtFloat(reduction)}% bandwidth reduction vs Raw JSON)`,
  );
}

function printSummary(benchmarks: ScenarioBenchmark[]): void {
  console.log('\n' + '='.repeat(80));
  console.log('## Overall Summary');
  console.log('='.repeat(80) + '\n');

  // Aggregate across all scenarios
  const totals: Map<string, { bytes: number; rawBytes: number; scenarios: number }> =
    new Map();

  for (const bench of benchmarks) {
    for (const r of bench.results) {
      const entry = totals.get(r.transportName) ?? {
        bytes: 0,
        rawBytes: 0,
        scenarios: 0,
      };
      entry.bytes += r.totalBytes;
      entry.rawBytes += bench.rawJsonBaseline;
      entry.scenarios++;
      totals.set(r.transportName, entry);
    }
  }

  // Print aggregate table
  console.log('| Transport            | Total Bytes (all scenarios) | Overall Compression |');
  console.log('|----------------------|-----------------------------|---------------------|');

  let overallWinner = '';
  let bestRatio = 0;

  for (const [name, entry] of totals) {
    const ratio = entry.rawBytes / entry.bytes;
    const ratioStr = `${fmtFloat(ratio, 2)}x`;
    console.log(
      `| ${padRight(name, 20)} | ${padLeft(fmtInt(entry.bytes), 27)} | ${padLeft(ratioStr, 19)} |`,
    );
    if (name !== 'Raw JSON' && ratio > bestRatio) {
      bestRatio = ratio;
      overallWinner = name;
    }
  }

  const winnerEntry = totals.get(overallWinner)!;
  const overallReduction =
    (1 - winnerEntry.bytes / winnerEntry.rawBytes) * 100;

  console.log(`\nOverall Winner: ${overallWinner}`);
  console.log(
    `  ${fmtFloat(bestRatio, 2)}x compression ratio across all scenarios`,
  );
  console.log(
    `  ${fmtFloat(overallReduction)}% average bandwidth reduction vs Raw JSON`,
  );

  // Key insights
  console.log('\nKey Insights:');
  for (const bench of benchmarks) {
    const titleName = bench.scenarioName
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    const best = bench.results
      .filter((r) => r.transportName !== 'Raw JSON')
      .reduce((a, b) => (a.totalBytes < b.totalBytes ? a : b));
    const reduction = (1 - best.totalBytes / bench.rawJsonBaseline) * 100;
    console.log(
      `  - ${titleName}: ${best.transportName} achieves ${fmtFloat(reduction)}% reduction`,
    );
  }
}

// ---------------------------------------------------------------------------
// JSON output (--json flag)
// ---------------------------------------------------------------------------

function printJson(benchmarks: ScenarioBenchmark[]): void {
  const output = {
    generatedAt: new Date().toISOString(),
    scenarios: benchmarks,
  };
  console.log(JSON.stringify(output, null, 2));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  const jsonMode = process.argv.includes('--json');

  const transports = createTransports();
  const scenarios = getAllScenarios();
  const benchmarks: ScenarioBenchmark[] = [];

  if (!jsonMode) {
    console.log('# Predictive Delta RTC — Benchmark Report');
    console.log(`> Generated ${new Date().toISOString()}`);
    console.log(`> Scenarios: ${scenarios.length} | Transports: ${transports.length}`);
  }

  for (const scenario of scenarios) {
    // Each scenario gets its own fresh set of transports for encoding
    const freshTransports = createTransports();
    const bench = runScenario(scenario, freshTransports);
    benchmarks.push(bench);

    if (!jsonMode) {
      printScenarioReport(bench);
    }
  }

  if (jsonMode) {
    printJson(benchmarks);
  } else {
    printSummary(benchmarks);
    console.log('');
  }
}

main();
