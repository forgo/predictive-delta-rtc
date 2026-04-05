import { describe, it, expect } from 'vitest';
import {
  LastValuePredictor,
  ConstantPredictor,
  LinearPredictor,
  CategoricalPredictor,
} from '../src/core/index.js';

// ---------------------------------------------------------------------------
// LastValuePredictor
// ---------------------------------------------------------------------------

describe('LastValuePredictor', () => {
  it('returns undefined before any update', () => {
    const p = new LastValuePredictor();
    expect(p.predict()).toBeUndefined();
  });

  it('has type "lastValue"', () => {
    const p = new LastValuePredictor();
    expect(p.type).toBe('lastValue');
  });

  it('predicts the last fed value', () => {
    const p = new LastValuePredictor();
    p.update(5);
    expect(p.predict()).toBe(5);
    p.update(10);
    expect(p.predict()).toBe(10);
  });

  it('handles non-numeric values', () => {
    const p = new LastValuePredictor();
    p.update('hello');
    expect(p.predict()).toBe('hello');
    p.update(null);
    expect(p.predict()).toBeNull();
  });

  it('reset() clears state back to undefined', () => {
    const p = new LastValuePredictor();
    p.update(42);
    expect(p.predict()).toBe(42);
    p.reset();
    expect(p.predict()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// ConstantPredictor
// ---------------------------------------------------------------------------

describe('ConstantPredictor', () => {
  it('returns undefined before any update', () => {
    const p = new ConstantPredictor();
    expect(p.predict()).toBeUndefined();
  });

  it('has type "constant"', () => {
    const p = new ConstantPredictor();
    expect(p.type).toBe('constant');
  });

  it('predicts the last fed value (same behavior as LastValue)', () => {
    const p = new ConstantPredictor();
    p.update(5);
    expect(p.predict()).toBe(5);
    p.update(10);
    expect(p.predict()).toBe(10);
  });

  it('reset() clears state back to undefined', () => {
    const p = new ConstantPredictor();
    p.update(99);
    expect(p.predict()).toBe(99);
    p.reset();
    expect(p.predict()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// LinearPredictor
// ---------------------------------------------------------------------------

describe('LinearPredictor', () => {
  it('returns undefined before any update', () => {
    const p = new LinearPredictor();
    expect(p.predict()).toBeUndefined();
  });

  it('has type "linear"', () => {
    const p = new LinearPredictor();
    expect(p.type).toBe('linear');
  });

  it('returns last value when only one sample exists', () => {
    const p = new LinearPredictor();
    p.update(10);
    expect(p.predict()).toBe(10);
  });

  it('extrapolates linearly from two samples: [10, 20] -> 30', () => {
    const p = new LinearPredictor();
    p.update(10);
    p.update(20);
    expect(p.predict()).toBe(30);
  });

  it('extrapolates from the two most recent samples: [10, 20, 25] -> 30', () => {
    const p = new LinearPredictor();
    p.update(10);
    p.update(20);
    p.update(25);
    // next = 25 + (25 - 20) = 30
    expect(p.predict()).toBe(30);
  });

  it('handles decreasing sequences: [100, 90] -> 80', () => {
    const p = new LinearPredictor();
    p.update(100);
    p.update(90);
    expect(p.predict()).toBe(80);
  });

  it('handles non-numeric values gracefully (stores as-is, returns numeric extrapolation)', () => {
    const p = new LinearPredictor();
    p.update(10);
    p.update('hello' as unknown);
    // curr = NaN (cast from 'hello'), prev = 10
    // predict = NaN + (NaN - 10) = NaN
    // The predictor should still function without throwing
    expect(() => p.predict()).not.toThrow();
  });

  it('reset() clears state back to undefined', () => {
    const p = new LinearPredictor();
    p.update(10);
    p.update(20);
    expect(p.predict()).toBe(30);
    p.reset();
    expect(p.predict()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// CategoricalPredictor
// ---------------------------------------------------------------------------

describe('CategoricalPredictor', () => {
  it('returns undefined before any update', () => {
    const p = new CategoricalPredictor();
    expect(p.predict()).toBeUndefined();
  });

  it('has type "categorical"', () => {
    const p = new CategoricalPredictor();
    expect(p.type).toBe('categorical');
  });

  it('predicts the most frequent value', () => {
    const p = new CategoricalPredictor();
    // Feed: a appears 4 times, b appears 2 times
    for (const v of ['a', 'b', 'a', 'a', 'b', 'a']) {
      p.update(v);
    }
    expect(p.predict()).toBe('a');
  });

  it('breaks ties by recency (most recent wins)', () => {
    const p = new CategoricalPredictor();
    // Feed equal counts: a=2, b=2, but b is more recent
    for (const v of ['a', 'b', 'a', 'b']) {
      p.update(v);
    }
    expect(p.predict()).toBe('b');
  });

  it('handles alternating values with reasonable prediction', () => {
    const p = new CategoricalPredictor();
    for (const v of ['x', 'y', 'x', 'y', 'x', 'y']) {
      p.update(v);
    }
    // Equal frequency, 'y' is most recent
    const prediction = p.predict();
    expect(['x', 'y']).toContain(prediction);
  });

  it('predicts single value after one update', () => {
    const p = new CategoricalPredictor();
    p.update('only');
    expect(p.predict()).toBe('only');
  });

  it('reset() clears state back to undefined', () => {
    const p = new CategoricalPredictor();
    p.update('a');
    p.update('a');
    p.update('b');
    expect(p.predict()).toBe('a');
    p.reset();
    expect(p.predict()).toBeUndefined();
  });

  it('uses a sliding window of 20 values', () => {
    const p = new CategoricalPredictor();
    // Feed 15 'a' values
    for (let i = 0; i < 15; i++) p.update('a');
    // Then feed 12 'b' values (pushes some 'a' out of the window of 20)
    for (let i = 0; i < 12; i++) p.update('b');
    // Window now has 8 'a' and 12 'b' => predict 'b'
    expect(p.predict()).toBe('b');
  });
});
