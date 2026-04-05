import type { Scenario, ScenarioMessage } from '../core/types.js';

/**
 * Simple seeded PRNG (LCG — linear congruential generator).
 * Period is 2^31. Good enough for deterministic test data.
 */
class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed & 0x7fffffff;
    if (this.state === 0) this.state = 1;
  }

  /** Returns a float in [0, 1). */
  next(): number {
    // LCG parameters from Numerical Recipes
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

  /** Returns true with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const USERS = ['user-alice', 'user-bob', 'user-carol'] as const;

/**
 * Simulates 3 users collaboratively editing a shared document.
 *
 * Most ticks only change cursor position, version, and timestamp.
 * Occasionally a user switch occurs. Rarely, activeUsers or formatting change.
 * Content totals grow slowly as users type.
 */
export class CollaborativeDocScenario implements Scenario {
  readonly name = 'collaborative-doc';
  readonly description =
    'Three users collaboratively editing a shared document. Most ticks change only cursor/version/timestamp — ideal for predictive delta.';
  readonly messageCount = 500;

  *generate(): IterableIterator<ScenarioMessage> {
    const rng = new SeededRandom(42);

    // Mutable state
    let version = 1;
    let timestamp = 1700000000000;
    let activeUsers = 3;
    let currentUserIdx = 0;
    let cursorLine = 1;
    let cursorCol = 1;
    let selectionActive = false;
    let selStartLine = 0;
    let selStartCol = 0;
    let selEndLine = 0;
    let selEndCol = 0;
    let totalLines = 120;
    let totalChars = 3600;
    let lastModifiedLine = 1;

    for (let i = 0; i < this.messageCount; i++) {
      version++;
      timestamp += 100; // Fixed 100ms tick rate (realistic for collaborative editors)

      const currentUser = USERS[currentUserIdx];
      let label: string;

      // Decide what happens this tick
      const roll = rng.next();

      if (roll < 0.45) {
        // --- Most common: current user types characters ---
        const charsTyped = rng.int(1, 8);
        cursorCol += charsTyped;
        totalChars += charsTyped;
        lastModifiedLine = cursorLine;

        // Occasionally hit enter
        if (rng.chance(0.12)) {
          totalLines++;
          cursorLine++;
          cursorCol = rng.int(1, 4); // indent
        }

        // Wrap long lines
        if (cursorCol > 80) {
          totalLines++;
          cursorLine++;
          cursorCol = rng.int(1, 8);
        }

        selectionActive = false;
        label = `${currentUser} types`;
      } else if (roll < 0.70) {
        // --- Current user moves cursor ---
        const direction = rng.next();
        if (direction < 0.3) {
          // Move up/down
          cursorLine = Math.max(1, Math.min(totalLines, cursorLine + rng.int(-5, 5)));
          cursorCol = rng.int(1, 40);
        } else if (direction < 0.6) {
          // Move within line
          cursorCol = rng.int(1, 60);
        } else {
          // Jump to a different section
          cursorLine = rng.int(1, totalLines);
          cursorCol = rng.int(1, 40);
        }
        lastModifiedLine = cursorLine;
        selectionActive = false;
        label = `${currentUser} moves cursor`;
      } else if (roll < 0.82) {
        // --- User switch ---
        const prevUser = currentUser;
        currentUserIdx = (currentUserIdx + rng.int(1, 2)) % USERS.length;
        cursorLine = rng.int(1, totalLines);
        cursorCol = rng.int(1, 40);
        selectionActive = false;
        label = `switch from ${prevUser} to ${USERS[currentUserIdx]}`;
      } else if (roll < 0.90) {
        // --- Selection ---
        selectionActive = true;
        selStartLine = cursorLine;
        selStartCol = cursorCol;
        const span = rng.int(0, 3);
        selEndLine = Math.min(totalLines, cursorLine + span);
        selEndCol = span === 0 ? cursorCol + rng.int(1, 20) : rng.int(1, 40);
        label = `${currentUser} selects text`;
      } else if (roll < 0.95) {
        // --- Delete text ---
        const charsDeleted = rng.int(1, 15);
        totalChars = Math.max(100, totalChars - charsDeleted);
        cursorCol = Math.max(1, cursorCol - rng.int(0, 5));
        lastModifiedLine = cursorLine;

        if (rng.chance(0.2)) {
          totalLines = Math.max(10, totalLines - 1);
          cursorLine = Math.max(1, cursorLine - 1);
        }
        selectionActive = false;
        label = `${currentUser} deletes text`;
      } else if (roll < 0.98) {
        // --- activeUsers changes ---
        activeUsers = rng.chance(0.6) ? 3 : 2;
        label = `activeUsers changes to ${activeUsers}`;
      } else {
        // --- Rare: content paste (big jump) ---
        const pastedLines = rng.int(5, 20);
        const pastedChars = rng.int(80, 400);
        totalLines += pastedLines;
        totalChars += pastedChars;
        cursorLine += pastedLines;
        lastModifiedLine = cursorLine;
        label = `${currentUser} pastes content`;
      }

      // Clamp values
      cursorLine = Math.max(1, Math.min(totalLines, cursorLine));
      cursorCol = Math.max(1, cursorCol);

      const activeUser = USERS[currentUserIdx];

      yield {
        label,
        data: {
          docId: 'doc-abc-123',
          version,
          timestamp,
          activeUsers,
          lastEditBy: activeUser,
          cursor: {
            userId: activeUser,
            line: cursorLine,
            column: cursorCol,
          },
          selection: {
            active: selectionActive,
            startLine: selectionActive ? selStartLine : 0,
            startCol: selectionActive ? selStartCol : 0,
            endLine: selectionActive ? selEndLine : 0,
            endCol: selectionActive ? selEndCol : 0,
          },
          content: {
            totalLines,
            totalChars,
            lastModifiedLine,
          },
          formatting: {
            theme: 'dark',
            fontSize: 14,
            tabSize: 2,
          },
        },
      };
    }
  }
}
