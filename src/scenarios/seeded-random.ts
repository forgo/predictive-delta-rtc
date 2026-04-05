/**
 * Deterministic pseudo-random number generator using a linear congruential
 * generator (LCG). Provides reproducible random sequences from a given seed,
 * which is essential for benchmark consistency across runs.
 *
 * Parameters are from Numerical Recipes. Period is 2^31.
 */
export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed & 0x7fffffff;
    if (this.state === 0) this.state = 1;
  }

  /** Returns a float in [0, 1). */
  next(): number {
    this.state = (this.state * 1664525 + 1013904223) & 0x7fffffff;
    return this.state / 0x80000000;
  }

  /** Returns an integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Pick a random element from an array. */
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }

  /** Returns true with the given probability (0-1). */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Approximate Gaussian sample using the Box-Muller transform. */
  gaussian(mean: number, stddev: number): number {
    const u1 = this.next() || 0.0001;
    const u2 = this.next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * stddev;
  }
}
