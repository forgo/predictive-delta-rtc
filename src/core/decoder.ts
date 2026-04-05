/**
 * PredictiveDeltaDecoder — reconstructs full messages from deltas produced
 * by PredictiveDeltaEncoder.
 *
 * The decoder mirrors the encoder exactly: same SchemaAnalyzer, same
 * predictors, same field ordering. It must be fed the same raw messages
 * during warmup so its predictors converge to the same state.
 */

import type { EncodedMessage, Predictor } from './types.js';
import { SchemaAnalyzer } from './schema-analyzer.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Unflatten a dot-separated key map back into a nested object.
 * e.g. { "cursor.x": 10, "cursor.y": 20 } → { cursor: { x: 10, y: 20 } }
 */
function unflatten(flat: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.');
    let current: Record<string, unknown> = result;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!(part in current) || typeof current[part] !== 'object' || current[part] === null) {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    current[parts[parts.length - 1]] = value;
  }

  return result;
}

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

export class PredictiveDeltaDecoder {
  private readonly analyzer: SchemaAnalyzer;

  constructor(warmupMessages?: number) {
    this.analyzer = new SchemaAnalyzer(warmupMessages);
  }

  /**
   * Feed a raw message during warmup. Must be called with the same messages
   * the encoder saw so that predictors stay in sync.
   */
  feedRaw(message: Record<string, unknown>): void {
    this.analyzer.analyze(message);
  }

  /**
   * Decode an EncodedMessage back into the full original message.
   *
   * For each field (sorted alphabetically to match encoder ordering):
   *   - matchBit === 1 → use the predictor's prediction
   *   - matchBit === 0 → use the value from the delta
   *
   * After reconstruction, all predictors are updated with the decoded values
   * so they stay in sync with the encoder's predictors.
   */
  decode(encoded: EncodedMessage): Record<string, unknown> {
    const predictors = this.analyzer.getPredictors();
    if (!predictors) {
      throw new Error('Decoder is not ready — feed warmup messages with feedRaw() first.');
    }

    const sortedKeys = Array.from(predictors.keys()).sort();
    const flat: Record<string, unknown> = {};

    for (let i = 0; i < sortedKeys.length; i++) {
      const key = sortedKeys[i];
      const predictor: Predictor = predictors.get(key)!;

      if (encoded.matchBits[i] === 1) {
        // Prediction was correct — use it
        flat[key] = predictor.predict();
      } else {
        // Prediction was wrong — use the delta value
        flat[key] = encoded.delta[key];
      }

      // Update the predictor with the actual (decoded) value
      predictor.update(flat[key]);
    }

    return unflatten(flat);
  }

  /** Returns true once warmup is complete and the decoder can decode. */
  isReady(): boolean {
    return this.analyzer.isReady();
  }

  /** Reset all state. */
  reset(): void {
    this.analyzer.reset();
  }
}
