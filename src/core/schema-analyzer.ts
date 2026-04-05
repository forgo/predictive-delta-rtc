/**
 * SchemaAnalyzer — observes a warmup window of messages, then classifies
 * each field and assigns the best predictor.
 *
 * Classification rules (applied in order after warmup):
 *   1. All values identical            → ConstantPredictor
 *   2. All numeric + monotonic         → LinearPredictor
 *   3. Unique values < 40% of count    → CategoricalPredictor
 *   4. Otherwise                       → LastValuePredictor
 *
 * Nested objects are flattened with dot-separated paths (e.g. "cursor.x").
 */

import type { Predictor } from './types.js';
import {
  ConstantPredictor,
  LinearPredictor,
  CategoricalPredictor,
  LastValuePredictor,
} from './predictors.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Recursively flatten a nested object into dot-separated keys with primitive values. */
export function flatten(
  obj: Record<string, unknown>,
  prefix = '',
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const key of Object.keys(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];

    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      // Recurse into nested plain objects
      Object.assign(result, flatten(value as Record<string, unknown>, fullKey));
    } else {
      result[fullKey] = value;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Per-field statistics collected during warmup
// ---------------------------------------------------------------------------

interface FieldStats {
  values: unknown[];
}

// ---------------------------------------------------------------------------
// SchemaAnalyzer
// ---------------------------------------------------------------------------

export class SchemaAnalyzer {
  private readonly warmupMessages: number;
  private messageCount = 0;
  private fieldStats = new Map<string, FieldStats>();
  private predictors: Map<string, Predictor> | null = null;

  constructor(warmupMessages = 5) {
    this.warmupMessages = warmupMessages;
  }

  /**
   * Feed a message. During warmup the analyzer collects statistics.
   * Once warmup completes, it classifies fields and returns the predictor map.
   * Subsequent calls return the existing map (predictors are not reclassified).
   */
  analyze(message: Record<string, unknown>): Map<string, Predictor> | null {
    const flat = flatten(message);

    if (this.predictors) {
      // Already classified — just update existing predictors with new values
      for (const [key, value] of Object.entries(flat)) {
        const pred = this.predictors.get(key);
        if (pred) pred.update(value);
      }
      return this.predictors;
    }

    // Collect stats during warmup
    this.messageCount++;

    for (const [key, value] of Object.entries(flat)) {
      let stats = this.fieldStats.get(key);
      if (!stats) {
        stats = { values: [] };
        this.fieldStats.set(key, stats);
      }
      stats.values.push(value);
    }

    // Check if warmup is complete
    if (this.messageCount < this.warmupMessages) {
      return null;
    }

    // Classify and create predictors
    this.predictors = new Map<string, Predictor>();

    for (const [key, stats] of this.fieldStats.entries()) {
      const predictor = this.classify(stats);
      // Replay warmup values so the predictor is caught up
      for (const val of stats.values) {
        predictor.update(val);
      }
      this.predictors.set(key, predictor);
    }

    return this.predictors;
  }

  /** Returns true once warmup is complete and predictors have been assigned. */
  isReady(): boolean {
    return this.predictors !== null;
  }

  /** Get current predictors, or null if warmup hasn't finished. */
  getPredictors(): Map<string, Predictor> | null {
    return this.predictors;
  }

  /** Reset all state so the analyzer can be reused. */
  reset(): void {
    this.messageCount = 0;
    this.fieldStats.clear();
    this.predictors = null;
  }

  // -------------------------------------------------------------------------
  // Classification
  // -------------------------------------------------------------------------

  private classify(stats: FieldStats): Predictor {
    const { values } = stats;

    // 1. All values identical → Constant
    if (this.allIdentical(values)) {
      return new ConstantPredictor();
    }

    // 2. All numeric and monotonically increasing or decreasing → Linear
    if (this.allNumericMonotonic(values)) {
      return new LinearPredictor();
    }

    // 3. Low cardinality (unique values < 40% of count) → Categorical
    const uniqueKeys = new Set(values.map((v) => JSON.stringify(v)));
    if (uniqueKeys.size < values.length * 0.4) {
      return new CategoricalPredictor();
    }

    // 4. Fallback → LastValue
    return new LastValuePredictor();
  }

  private allIdentical(values: unknown[]): boolean {
    if (values.length === 0) return true;
    const first = JSON.stringify(values[0]);
    return values.every((v) => JSON.stringify(v) === first);
  }

  private allNumericMonotonic(values: unknown[]): boolean {
    if (values.length < 2) return false;
    if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return false;

    const nums = values as number[];
    let increasing = true;
    let decreasing = true;

    for (let i = 1; i < nums.length; i++) {
      if (nums[i] <= nums[i - 1]) increasing = false;
      if (nums[i] >= nums[i - 1]) decreasing = false;
    }

    return increasing || decreasing;
  }
}
