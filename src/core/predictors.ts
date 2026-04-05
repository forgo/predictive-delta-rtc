/**
 * Predictor implementations for the Predictive Delta encoding system.
 *
 * Each predictor guesses the next value of a field based on its history.
 * The encoder only transmits fields where the prediction was wrong.
 */

import type { FieldType, Predictor } from './types.js';

// ---------------------------------------------------------------------------
// LastValuePredictor — predicts "same as last time" (general fallback)
// ---------------------------------------------------------------------------

export class LastValuePredictor implements Predictor {
  readonly type: FieldType = 'lastValue';
  private lastValue: unknown = undefined;
  private hasValue = false;

  predict(): unknown {
    return this.hasValue ? this.lastValue : undefined;
  }

  update(value: unknown): void {
    this.lastValue = value;
    this.hasValue = true;
  }

  reset(): void {
    this.lastValue = undefined;
    this.hasValue = false;
  }
}

// ---------------------------------------------------------------------------
// ConstantPredictor — identical to LastValue, but semantically marks the
// field as constant (never expected to change after the first value).
// ---------------------------------------------------------------------------

export class ConstantPredictor implements Predictor {
  readonly type: FieldType = 'constant';
  private value: unknown = undefined;
  private hasValue = false;

  predict(): unknown {
    return this.hasValue ? this.value : undefined;
  }

  update(value: unknown): void {
    this.value = value;
    this.hasValue = true;
  }

  reset(): void {
    this.value = undefined;
    this.hasValue = false;
  }
}

// ---------------------------------------------------------------------------
// LinearPredictor — for numeric fields with a steady rate of change.
// Tracks two previous values and extrapolates: next = curr + (curr - prev).
// Falls back to last-value prediction when there's insufficient history.
// ---------------------------------------------------------------------------

export class LinearPredictor implements Predictor {
  readonly type: FieldType = 'linear';
  private prev: number | undefined = undefined;
  private curr: number | undefined = undefined;

  predict(): unknown {
    if (this.curr === undefined) return undefined;
    if (this.prev === undefined) return this.curr; // only one sample — last value
    return this.curr + (this.curr - this.prev);
  }

  update(value: unknown): void {
    const num = value as number;
    this.prev = this.curr;
    this.curr = num;
  }

  reset(): void {
    this.prev = undefined;
    this.curr = undefined;
  }
}

// ---------------------------------------------------------------------------
// CategoricalPredictor — tracks frequency of the last 20 values and predicts
// the most frequent one. Ties are broken by recency (most recent wins).
// ---------------------------------------------------------------------------

const WINDOW_SIZE = 20;

export class CategoricalPredictor implements Predictor {
  readonly type: FieldType = 'categorical';
  private window: unknown[] = [];

  predict(): unknown {
    if (this.window.length === 0) return undefined;

    // Count frequencies. We use JSON.stringify as a stable key for any value.
    const freq = new Map<string, { count: number; lastIndex: number; value: unknown }>();

    for (let i = 0; i < this.window.length; i++) {
      const key = JSON.stringify(this.window[i]);
      const entry = freq.get(key);
      if (entry) {
        entry.count++;
        entry.lastIndex = i;
      } else {
        freq.set(key, { count: 1, lastIndex: i, value: this.window[i] });
      }
    }

    // Find the value with highest frequency; tiebreak by most recent (highest lastIndex).
    let best: { count: number; lastIndex: number; value: unknown } | undefined;
    for (const entry of freq.values()) {
      if (
        !best ||
        entry.count > best.count ||
        (entry.count === best.count && entry.lastIndex > best.lastIndex)
      ) {
        best = entry;
      }
    }

    return best!.value;
  }

  update(value: unknown): void {
    this.window.push(value);
    if (this.window.length > WINDOW_SIZE) {
      this.window.shift();
    }
  }

  reset(): void {
    this.window = [];
  }
}
