import type { Scenario, ScenarioMessage } from '../core/types.js';
import { SeededRandom } from './seeded-random.js';

const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyz0123456789';

const CATEGORIES = Array.from({ length: 20 }, (_, i) => `type-${i + 1}`);

const NESTED_C_VALUES = [
  'alpha', 'beta', 'gamma', 'delta', 'epsilon',
  'zeta', 'eta', 'theta', 'iota', 'kappa',
  'lambda', 'mu', 'nu', 'xi', 'omicron',
  'pi', 'rho', 'sigma', 'tau', 'upsilon',
  'phi', 'chi', 'psi', 'omega', 'random',
  'chaos', 'entropy', 'noise', 'static', 'flux',
] as const;

/**
 * Worst case for predictive delta: every field is random each tick.
 *
 * The only predictable field is the monotonically increasing timestamp.
 * This scenario demonstrates that predictive delta degrades gracefully —
 * mispredicted fields are sent in full, with only a small matchBits
 * overhead on top of the raw data.
 */
export class AdversarialScenario implements Scenario {
  readonly name = 'adversarial';
  readonly description =
    'Highly random data with no predictable structure. Worst case for predictive delta — shows graceful degradation.';
  readonly messageCount = 500;

  *generate(): IterableIterator<ScenarioMessage> {
    const rng = new SeededRandom(42);

    let timestamp = 1700000000000;

    for (let i = 0; i < this.messageCount; i++) {
      // Timestamp is the one predictable field — steady ~100ms increments
      timestamp += rng.int(90, 110);

      yield {
        label: `random message #${i + 1}`,
        data: {
          id: `msg-${randomString(rng, 8)}`,
          timestamp,
          randomFloat: Math.round(rng.next() * 10000) / 10000,
          randomInt: rng.int(0, 100000),
          randomString: randomString(rng, 6),
          randomBool: rng.next() < 0.5,
          nested: {
            a: Math.round(rng.next() * 1000) / 1000,
            b: Math.round(rng.next() * 1000) / 1000,
            c: rng.pick(NESTED_C_VALUES),
          },
          category: rng.pick(CATEGORIES),
          payload: randomString(rng, 50),
        },
      };
    }
  }
}

function randomString(rng: SeededRandom, length: number): string {
  let result = '';
  for (let i = 0; i < length; i++) {
    result += ALPHANUMERIC[Math.floor(rng.next() * ALPHANUMERIC.length)];
  }
  return result;
}
