/**
 * PredictiveDeltaEncoder — encodes structured messages by predicting each
 * field's next value and only sending the fields where the prediction was wrong.
 *
 * During the warmup phase, returns null (caller should send raw messages).
 * After warmup, returns an EncodedMessage containing only the delta.
 */

import type { EncodedMessage, Predictor } from './types.js';
import { SchemaAnalyzer, flatten } from './schema-analyzer.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deep equality check using JSON serialization. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // For objects/arrays, compare serialized forms
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Encoder
// ---------------------------------------------------------------------------

export class PredictiveDeltaEncoder {
  private readonly analyzer: SchemaAnalyzer;
  private seq = 0;

  constructor(warmupMessages?: number) {
    this.analyzer = new SchemaAnalyzer(warmupMessages);
  }

  /**
   * Encode a message.
   *
   * During warmup: feeds the message to the analyzer and returns null.
   * After warmup: compares predictions to actuals, returns a compact delta.
   */
  encode(message: Record<string, unknown>): EncodedMessage | null {
    const flat = flatten(message);

    // During warmup, let the analyzer collect stats.
    // When warmup completes (Nth message), the analyzer creates predictors and
    // replays all N values into them. We return null for this message too so the
    // transport sends it as raw — this keeps encoder/decoder predictor state
    // identical (the decoder's feedRaw also replays the same N values, no more).
    if (!this.analyzer.isReady()) {
      this.analyzer.analyze(message);
      return null;
    }

    const predictors = this.analyzer.getPredictors()!;
    // Use sorted keys for consistent ordering with the decoder
    const sortedKeys = Array.from(predictors.keys()).sort();

    const matchBits: number[] = [];
    const delta: Record<string, unknown> = {};

    for (const key of sortedKeys) {
      const predictor: Predictor = predictors.get(key)!;
      const predicted = predictor.predict();
      const actual = flat[key];

      if (deepEqual(predicted, actual)) {
        matchBits.push(1);
      } else {
        matchBits.push(0);
        delta[key] = actual;
      }

      // Always update the predictor with the actual value
      predictor.update(actual);
    }

    // Handle fields that appear in this message but weren't seen during warmup
    for (const key of Object.keys(flat).sort()) {
      if (!predictors.has(key)) {
        matchBits.push(0);
        delta[key] = flat[key];
      }
    }

    return {
      seq: this.seq++,
      matchBits,
      delta,
      fieldCount: sortedKeys.length,
    };
  }

  /** Reset all state (analyzer, sequence counter, predictors). */
  reset(): void {
    this.analyzer.reset();
    this.seq = 0;
  }
}
