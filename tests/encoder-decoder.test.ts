import { describe, it, expect } from 'vitest';
import {
  PredictiveDeltaEncoder,
  PredictiveDeltaDecoder,
  flatten,
} from '../src/core/index.js';
import type { EncodedMessage } from '../src/core/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a simple message with known field types. */
function makeMessage(i: number): Record<string, unknown> {
  return {
    type: 'update',                      // constant
    version: i + 1,                      // linear (incrementing)
    timestamp: 1000 + i * 100,           // linear (incrementing)
    user: ['alice', 'bob'][i % 2],       // categorical
    content: `message-${i}`,             // changes every time (lastValue)
  };
}

/** Create a message with nested objects. */
function makeNestedMessage(i: number): Record<string, unknown> {
  return {
    type: 'cursor-move',
    cursor: {
      x: 100 + i * 10,
      y: 200 + i * 5,
    },
    meta: {
      user: 'alice',
      session: {
        id: 'sess-001',
      },
    },
    seq: i,
  };
}

// ---------------------------------------------------------------------------
// Warmup behavior
// ---------------------------------------------------------------------------

describe('Encoder warmup behavior', () => {
  it('returns null during warmup phase', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    for (let i = 0; i < 2; i++) {
      const result = encoder.encode(makeMessage(i));
      expect(result).toBeNull();
    }
  });

  it('returns null for the warmup-completing message, then encodes the next', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    // Feed 3 warmup messages — all return null, including the 3rd (which
    // completes warmup internally but still returns null to keep encoder/
    // decoder predictor state in sync).
    for (let i = 0; i < 3; i++) {
      expect(encoder.encode(makeMessage(i))).toBeNull();
    }

    // The 4th message is the first to return an EncodedMessage
    const result = encoder.encode(makeMessage(3));
    expect(result).not.toBeNull();
    expect(result).toHaveProperty('seq');
    expect(result).toHaveProperty('matchBits');
    expect(result).toHaveProperty('delta');
    expect(result).toHaveProperty('fieldCount');
  });
});

// ---------------------------------------------------------------------------
// Encoder-decoder roundtrip
// ---------------------------------------------------------------------------

describe('Encoder-decoder roundtrip', () => {
  const WARMUP = 3;

  it('decodes messages to match original input across 15 messages', () => {
    const encoder = new PredictiveDeltaEncoder(WARMUP);
    const decoder = new PredictiveDeltaDecoder(WARMUP);

    const messages: Record<string, unknown>[] = [];
    for (let i = 0; i < 15; i++) {
      messages.push(makeMessage(i));
    }

    // Mirror the PredictiveDeltaTransport pattern: the transitional message
    // (where warmup completes) is fed as raw to the decoder too, and we
    // start decoding deltas from the message after that.
    let encoderReady = false;

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const encoded = encoder.encode(msg);

      const wasReady = encoderReady;
      if (encoded !== null) encoderReady = true;

      if (!wasReady) {
        // Warmup phase (including transitional): feed raw to decoder
        decoder.feedRaw(msg);
      } else {
        // Post-warmup: decode and verify exact match
        const decoded = decoder.decode(encoded!);
        expect(decoded, `message ${i} should roundtrip exactly`).toEqual(msg);
      }
    }
  });

  it('handles various field types correctly over many messages', () => {
    const encoder = new PredictiveDeltaEncoder(WARMUP);
    const decoder = new PredictiveDeltaDecoder(WARMUP);

    const statuses = ['active', 'idle', 'typing', 'active', 'active'];

    let encoderReady = false;

    for (let i = 0; i < 20; i++) {
      const msg: Record<string, unknown> = {
        constant_field: 'never-changes',
        counter: i * 10,
        temperature: 20.5 + i * 0.1,
        status: statuses[i % statuses.length],
        label: `item-${i}`,
        flag: i % 3 === 0,
      };

      const encoded = encoder.encode(msg);

      const wasReady = encoderReady;
      if (encoded !== null) encoderReady = true;

      if (!wasReady) {
        decoder.feedRaw(msg);
      } else {
        const decoded = decoder.decode(encoded!);
        expect(decoded, `mixed-type message ${i} should roundtrip`).toEqual(msg);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Delta content verification
// ---------------------------------------------------------------------------

describe('Delta content', () => {
  it('omits constant fields from the delta after warmup', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    // All warmup messages have the same 'type' field
    for (let i = 0; i < 3; i++) {
      encoder.encode({ type: 'fixed', value: i * 10 });
    }

    // Post-warmup: type is still 'fixed' => should be predicted correctly
    const encoded = encoder.encode({ type: 'fixed', value: 30 });
    expect(encoded).not.toBeNull();
    expect(encoded!.delta).not.toHaveProperty('type');
  });

  it('includes changing fields in the delta', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    for (let i = 0; i < 3; i++) {
      encoder.encode({ type: 'fixed', value: `changing-${i}` });
    }

    // Post-warmup: 'value' changes unpredictably
    const encoded = encoder.encode({ type: 'fixed', value: 'something-new' });
    expect(encoded).not.toBeNull();
    expect(encoded!.delta).toHaveProperty('value');
    expect(encoded!.delta['value']).toBe('something-new');
  });

  it('matchBits has correct length matching fieldCount', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    for (let i = 0; i < 3; i++) {
      encoder.encode({ a: 1, b: i, c: 'cat' });
    }

    const encoded = encoder.encode({ a: 1, b: 3, c: 'cat' });
    expect(encoded).not.toBeNull();
    expect(encoded!.matchBits.length).toBe(encoded!.fieldCount);
  });
});

// ---------------------------------------------------------------------------
// Nested objects (dot-notation flattening and unflattening)
// ---------------------------------------------------------------------------

describe('Nested object handling', () => {
  it('flatten() converts nested objects to dot-separated keys', () => {
    const flat = flatten({
      cursor: { x: 10, y: 20 },
      meta: { user: 'alice', session: { id: 'abc' } },
    });

    expect(flat).toEqual({
      'cursor.x': 10,
      'cursor.y': 20,
      'meta.user': 'alice',
      'meta.session.id': 'abc',
    });
  });

  it('roundtrips nested objects through encoder-decoder', () => {
    const WARMUP = 3;
    const encoder = new PredictiveDeltaEncoder(WARMUP);
    const decoder = new PredictiveDeltaDecoder(WARMUP);

    let encoderReady = false;

    for (let i = 0; i < 15; i++) {
      const msg = makeNestedMessage(i);
      const encoded = encoder.encode(msg);

      const wasReady = encoderReady;
      if (encoded !== null) encoderReady = true;

      if (!wasReady) {
        decoder.feedRaw(msg);
      } else {
        const decoded = decoder.decode(encoded!);
        expect(decoded, `nested message ${i} should roundtrip`).toEqual(msg);
      }
    }
  });

  it('correctly predicts constant nested fields', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    for (let i = 0; i < 3; i++) {
      encoder.encode(makeNestedMessage(i));
    }

    const encoded = encoder.encode(makeNestedMessage(3));
    expect(encoded).not.toBeNull();
    // meta.user and meta.session.id are constant => should not be in delta
    expect(encoded!.delta).not.toHaveProperty('meta.user');
    expect(encoded!.delta).not.toHaveProperty('meta.session.id');
  });
});

// ---------------------------------------------------------------------------
// Reset behavior
// ---------------------------------------------------------------------------

describe('Encoder/Decoder reset', () => {
  it('encoder returns null again after reset', () => {
    const encoder = new PredictiveDeltaEncoder(3);

    for (let i = 0; i < 5; i++) {
      encoder.encode(makeMessage(i));
    }

    encoder.reset();

    // Should be back in warmup mode
    const result = encoder.encode(makeMessage(0));
    expect(result).toBeNull();
  });

  it('decoder is not ready after reset', () => {
    const decoder = new PredictiveDeltaDecoder(3);

    for (let i = 0; i < 3; i++) {
      decoder.feedRaw(makeMessage(i));
    }
    expect(decoder.isReady()).toBe(true);

    decoder.reset();
    expect(decoder.isReady()).toBe(false);
  });
});
