/**
 * Core types for the Predictive Delta encoding system.
 *
 * The key abstraction: every field in a structured message gets its own
 * predictor. The encoder sends only the fields that the predictor got wrong.
 * The decoder runs the same predictors and fills in the rest.
 */

// --- Predictor types ---

export type FieldType =
  | 'constant'    // Field rarely/never changes
  | 'linear'      // Numeric field changing at a steady rate (timestamps, counters)
  | 'categorical' // Field drawn from a small set of values
  | 'lastValue'   // General fallback: predict "same as last time"
  | 'structural'; // Nested object — recurse

export interface Predictor {
  readonly type: FieldType;
  /** Return the predicted next value for this field. */
  predict(): unknown;
  /** Feed the actual value so the predictor can learn. */
  update(value: unknown): void;
  /** Reset predictor state. */
  reset(): void;
}

// --- Encoded message wire format ---

export interface EncodedMessage {
  /** Sequence number for ordering / sync. */
  seq: number;
  /** Bitmask: bit i = 1 means field i matched its prediction (omitted from delta). */
  matchBits: number[];
  /** Only the fields whose predictions were wrong. */
  delta: Record<string, unknown>;
  /** Total field count (so decoder knows how many bits to read). */
  fieldCount: number;
}

// --- Transport layer ---

export interface TransportMetrics {
  transportName: string;
  messagesSent: number;
  totalBytesOut: number;
  /** Per-message byte counts (for charting). */
  bytesPerMessage: number[];
  /** Per-message compression ratio vs raw JSON. */
  compressionRatios: number[];
  /** Per-message encoding time in microseconds. */
  encodingTimeUs: number[];
}

export interface TransportCodec {
  readonly name: string;
  /** Encode a message to bytes. Returns the encoded buffer. */
  encode(message: Record<string, unknown>): Uint8Array;
  /** Decode bytes back to the original message. */
  decode(data: Uint8Array): Record<string, unknown>;
  /** Reset internal state (between scenarios). */
  reset(): void;
  /** Get accumulated metrics. */
  getMetrics(): TransportMetrics;
}

// --- Scenario ---

export interface ScenarioMessage {
  /** The structured message to transmit. */
  data: Record<string, unknown>;
  /** Optional label for this tick (for display). */
  label?: string;
}

export interface Scenario {
  readonly name: string;
  readonly description: string;
  readonly messageCount: number;
  /** Generate all messages for this scenario. */
  generate(): IterableIterator<ScenarioMessage>;
}

// --- Benchmark results ---

export interface BenchmarkResult {
  scenarioName: string;
  transportName: string;
  messageCount: number;
  totalBytes: number;
  avgBytesPerMessage: number;
  compressionRatio: number;
  avgEncodingTimeUs: number;
  /** Per-message byte counts for plotting. */
  timeline: number[];
}

export interface ScenarioBenchmark {
  scenarioName: string;
  scenarioDescription: string;
  rawJsonBaseline: number;
  results: BenchmarkResult[];
}
