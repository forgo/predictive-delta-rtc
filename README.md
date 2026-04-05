# Predictive Delta RTC

**Bandwidth compression for structured real-time messages.**
Predict each field's next value. Only send the ones you got wrong.

---

## The Core Insight

Most fields in structured real-time messages are predictable. In a collaborative
editing session, the `docId` never changes, the `version` increments by one, and
the user's `theme` stays `"dark"` for hours. A typical update touches 2 out of
15 fields -- yet traditional transports serialize all 15 every time. Predictive
Delta RTC assigns a statistical predictor to each field, transmits only the
mispredictions, and lets the decoder reconstruct the rest. The result is 4-8x
compression on real-world workloads, with no dictionary exchange and no training
phase longer than 5 messages.

---

## Benchmark Results

All benchmarks: 500 messages per scenario, compared against Raw JSON, Gzip, and
JSON Patch (RFC 6902).

### Collaborative Document Editing (3 users, shared document)

| Transport        | Total Bytes | Avg Bytes/Msg | Compression |
|------------------|-------------|---------------|-------------|
| Raw JSON         | 181,816     | 363.6         | 1.00x       |
| Gzip             | 118,601     | 237.2         | 1.53x       |
| JSON Patch       | 140,043     | 280.1         | 1.30x       |
| **Predictive Delta** | **46,799** | **93.6**   | **3.89x**   |

**Winner: Predictive Delta -- 74.3% bandwidth reduction.**

### IoT Sensor Dashboard (8 weather sensors)

| Transport        | Total Bytes | Avg Bytes/Msg | Compression |
|------------------|-------------|---------------|-------------|
| Raw JSON         | 186,637     | 373.3         | 1.00x       |
| Gzip             | 131,083     | 262.2         | 1.42x       |
| JSON Patch       | 83,302      | 166.6         | 2.24x       |
| **Predictive Delta** | **24,426** | **48.9**   | **7.64x**   |

**Winner: Predictive Delta -- 86.9% bandwidth reduction.**

### Adversarial (random data -- worst case)

| Transport        | Total Bytes | Avg Bytes/Msg | Compression |
|------------------|-------------|---------------|-------------|
| Raw JSON         | 127,023     | 254.0         | 1.00x       |
| **Gzip**         | **97,986**  | **196.0**     | **1.30x**   |
| JSON Patch       | 297,415     | 594.8         | 0.43x       |
| Predictive Delta | 134,000     | 268.0         | 0.95x       |

**Winner: Gzip.** Predictive Delta degrades gracefully -- only 5% overhead on
fully random data. JSON Patch, by contrast, more than doubles the payload.

---

## How It Works

### 1. Schema analysis (warmup)

The first 5 messages are sent as raw JSON. During this window the encoder
analyzes each field's behavior: does it stay constant? Increment linearly? Cycle
through a small set of values?

### 2. Per-field predictors

Each field is assigned one of four predictor types based on the warmup analysis:

| Predictor    | Strategy                                 | Best for                     |
|--------------|------------------------------------------|------------------------------|
| `constant`   | Always predict the first observed value   | IDs, config flags, labels    |
| `linear`     | Extrapolate: `next = curr + (curr - prev)` | Timestamps, counters, versions |
| `categorical`| Predict the most frequent recent value    | Enums, status codes, modes   |
| `lastValue`  | Predict "same as last time"               | General fallback             |

### 3. Encode: compare predictions to actuals

```
Message N:   { docId: "abc", version: 42, cursor: {x: 10, y: 5}, theme: "dark" }
                  |              |              |         |           |
Predictor:     constant       linear        lastVal   lastVal    constant
Predicted:     "abc"            42            10        5         "dark"
Actual:        "abc"            43            10        7         "dark"
                MATCH           MISS          MATCH     MISS      MATCH
                                 |                       |
Wire:        matchBits: "d4" + delta: { version: 43, cursor.y: 7 }
             (14 bytes vs 82 bytes raw -- 83% reduction)
```

- Fields that matched their prediction are recorded as `1` bits in a hex-packed
  bitmask.
- Only mismatched fields are included in the delta payload.
- The wire format is a single header byte (`0x00` = raw, `0x01` = delta)
  followed by the compact JSON `{ m: "<hex>", d: { ...delta } }`.

### 4. Decode: mirror the encoder

The decoder runs identical predictors in lockstep. It reads the matchBits,
fills in predicted values for `1` bits, and takes delta values for `0` bits.
No separate codebook or dictionary is needed -- the decoder's state is
deterministic given the same message stream.

---

## When to Use This

- **Collaborative editing** -- Figma, Google Docs, or any CRDT-based system
  where most fields (doc ID, user ID, formatting) stay constant across updates.
- **IoT / sensor dashboards** -- Sensors report 20 fields but only temperature
  changes; the rest (location, unit, device ID) are static.
- **Multiplayer game state** -- Player position changes every frame, but health,
  inventory, team, and skin do not.
- **Real-time financial data** -- Ticker symbol and exchange are constant;
  price moves by small, often predictable increments.
- **Any WebSocket / WebRTC structured data stream** where messages share a
  stable schema and most fields are repetitive.

## When NOT to Use This

- **Fully random or unpredictable data.** If every field changes unpredictably
  every message, there is nothing to predict. Use gzip.
- **Binary or media streams.** Audio, video, and image data need purpose-built
  codecs (Opus, VP9, etc.), not JSON-level compression.
- **Messages with no repeated structure.** Predictive Delta relies on a stable
  set of field names across messages. One-off heterogeneous payloads will not
  benefit.

---

## Quick Start

```bash
npm install
npm run benchmark    # See compression results across all scenarios
npm run dev          # Launch live demo dashboard
npm test             # Run test suite
```

---

## Live Demo

Run `npm run dev` and open `http://localhost:3000`. The dashboard lets you:

1. Select a scenario (collaborative editing, sensor dashboard, or adversarial).
2. Watch messages stream in real time with a side-by-side comparison of all four
   transports.
3. See per-message byte counts, cumulative totals, and compression ratios
   update live on interactive charts.

---

## Architecture

```
src/
  core/
    types.ts              Core interfaces (Predictor, EncodedMessage, TransportCodec)
    schema-analyzer.ts    Warmup analysis — assigns predictor types to fields
    predictors.ts         Predictor implementations (constant, linear, categorical, lastValue)
    encoder.ts            Encodes messages by diffing predictions against actuals
    decoder.ts            Mirrors the encoder to reconstruct full messages
    index.ts              Barrel export
  transports/
    predictive-delta.ts   Wire format: header byte + hex-packed matchBits + delta
    raw.ts                Baseline: raw JSON serialization
    gzip.ts               Gzip-compressed JSON
    json-patch.ts         RFC 6902 JSON Patch
    index.ts              Barrel export
  scenarios/
    collaborative-doc.ts  3-user document editing simulation
    sensor-dashboard.ts   8-sensor IoT weather station
    adversarial.ts        Fully random data (worst case)
    index.ts              Barrel export
  benchmark/
    run.ts                Benchmark runner — all scenarios x all transports
  server/
    index.ts              Dev server for the live demo dashboard
tests/                    Test suite
public/                   Dashboard frontend assets
```

---

## API

```typescript
import { PredictiveDeltaTransport } from 'predictive-delta-rtc';

const transport = new PredictiveDeltaTransport(/* warmupMessages = 5 */);

// Encode
const encoded: Uint8Array = transport.encode(message);

// Decode (on the receiving side)
const decoded: Record<string, unknown> = transport.decode(encoded);

// Reset state (between sessions or scenarios)
transport.reset();

// Access metrics
const metrics = transport.getMetrics();
// metrics.totalBytesOut, metrics.compressionRatios, metrics.bytesPerMessage, ...
```

The encoder and decoder maintain synchronized internal state. Messages must be
processed in order. Call `reset()` when starting a new session.

---

## How Predictors Work

**Constant** -- Stores the first value seen and always predicts it. Ideal for
fields like `docId` or `sensorType` that never change within a session. Cost
when correct: zero bytes.

**Linear** -- Tracks the two most recent numeric values and extrapolates:
`next = current + (current - previous)`. Catches steady counters, incrementing
versions, and linear sensor drift. Falls back to last-value when there is only
one sample.

**Categorical** -- Maintains a sliding window of the 20 most recent values and
predicts the most frequent one (ties broken by recency). Effective for fields
that cycle through a small set: `status: "idle" | "active" | "error"`.

**Last Value** -- The general fallback. Predicts that the field will be the same
as it was last time. Surprisingly effective for fields that change infrequently
but do not fit the other predictor profiles.

---

## Test Suite

The project includes 57 tests covering:

- **Round-trip correctness** -- every decoded message matches the original input
  exactly, across all scenarios.
- **Predictor accuracy** -- each predictor type is tested against known
  sequences to verify prediction logic.
- **Edge cases** -- empty messages, new fields appearing mid-stream, nested
  objects, and type changes between messages.
- **Warmup behavior** -- verifies that raw messages are sent during warmup and
  that the transition to delta encoding is seamless.
- **Wire format** -- matchBits hex packing/unpacking, header byte correctness,
  and compact JSON structure.

Run the full suite with `npm test`.

---

## License

MIT
