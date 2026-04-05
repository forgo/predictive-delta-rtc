/**
 * PredictiveDeltaTransport — uses the core PredictiveDeltaEncoder/Decoder
 * to send only the fields where the predictor's guess was wrong.
 *
 * Wire format:
 *   Byte 0:  header — 0x00 = raw JSON (warmup), 0x01 = encoded delta
 *   Bytes 1+: payload
 *
 * During warmup the encoder returns null, so we fall back to raw JSON.
 * After warmup, we serialize the EncodedMessage as JSON.
 */

import { PredictiveDeltaEncoder, PredictiveDeltaDecoder } from '../core/index.js';
import type { TransportCodec, TransportMetrics } from '../core/types.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Pack an array of 0/1 matchBits into a hex string.
 * Each hex character encodes 4 bits (fields), MSB first.
 * Example: [1,1,0,1, 0,1,0,0] → "d4"
 */
function packMatchBitsHex(bits: number[]): string {
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) {
    let nibble = 0;
    for (let j = 0; j < 4 && i + j < bits.length; j++) {
      if (bits[i + j]) nibble |= (1 << (3 - j));
    }
    hex += nibble.toString(16);
  }
  return hex;
}

/**
 * Unpack a hex string back to an array of 0/1 matchBits.
 * Inverse of {@link packMatchBitsHex}. May produce up to 3 trailing
 * padding bits; the decoder ignores them since it iterates by field count.
 */
function unpackMatchBitsHex(hex: string): number[] {
  const bits: number[] = [];
  for (const ch of hex) {
    const nibble = parseInt(ch, 16);
    bits.push((nibble >> 3) & 1);
    bits.push((nibble >> 2) & 1);
    bits.push((nibble >> 1) & 1);
    bits.push(nibble & 1);
  }
  return bits;
}

/** Header byte indicating payload type. */
const HEADER_RAW = 0x00;
const HEADER_ENCODED = 0x01;

export class PredictiveDeltaTransport implements TransportCodec {
  readonly name = 'PredictiveDelta';

  private encoder: PredictiveDeltaEncoder;
  private decoder: PredictiveDeltaDecoder;
  private readonly warmupMessages: number;
  private encoderReady = false;

  private messagesSent = 0;
  private totalBytesOut = 0;
  private bytesPerMessage: number[] = [];
  private compressionRatios: number[] = [];
  private encodingTimeUs: number[] = [];

  constructor(warmupMessages = 5) {
    this.warmupMessages = warmupMessages;
    this.encoder = new PredictiveDeltaEncoder(warmupMessages);
    this.decoder = new PredictiveDeltaDecoder(warmupMessages);
  }

  encode(message: Record<string, unknown>): Uint8Array {
    const start = performance.now();

    // Measure raw JSON size for compression ratio
    const rawJson = JSON.stringify(message);
    const rawSize = textEncoder.encode(rawJson).byteLength;

    const encoded = this.encoder.encode(message);

    // On the message where warmup completes, the encoder returns an
    // EncodedMessage for the first time. However the decoder still needs
    // this message as a raw feedRaw() call to finish *its* warmup. So we
    // send the transitional message as HEADER_RAW and start sending deltas
    // from the *next* message onward.
    const wasReady = this.encoderReady;
    if (encoded !== null) this.encoderReady = true;

    let payload: Uint8Array;

    if (!wasReady) {
      // Warmup phase (including the transitional message): send raw JSON
      const jsonBytes = textEncoder.encode(rawJson);
      payload = new Uint8Array(1 + jsonBytes.byteLength);
      payload[0] = HEADER_RAW;
      payload.set(jsonBytes, 1);
    } else {
      // Post-warmup: compact wire format
      // Pack matchBits into a hex string (20 bits → "f7b2e" instead of [1,1,1,0,...])
      // Use short keys and drop seq/fieldCount (decoder infers from state)
      const enc = encoded!;
      const hexBits = packMatchBitsHex(enc.matchBits);
      const compactJson = JSON.stringify({ m: hexBits, d: enc.delta });
      const deltaBytes = textEncoder.encode(compactJson);
      payload = new Uint8Array(1 + deltaBytes.byteLength);
      payload[0] = HEADER_ENCODED;
      payload.set(deltaBytes, 1);
    }

    const elapsed = (performance.now() - start) * 1000; // ms → µs

    // Track metrics
    this.messagesSent++;
    this.totalBytesOut += payload.byteLength;
    this.bytesPerMessage.push(payload.byteLength);
    this.compressionRatios.push(rawSize / payload.byteLength);
    this.encodingTimeUs.push(elapsed);

    return payload;
  }

  decode(data: Uint8Array): Record<string, unknown> {
    const header = data[0];
    const payloadBytes = data.slice(1);

    if (header === HEADER_RAW) {
      // Warmup phase: decode raw JSON, feed to decoder so predictors stay in sync
      const json = textDecoder.decode(payloadBytes);
      const message = JSON.parse(json) as Record<string, unknown>;
      this.decoder.feedRaw(message);
      return message;
    }

    // Post-warmup: parse compact format and reconstruct EncodedMessage
    const json = textDecoder.decode(payloadBytes);
    const compact = JSON.parse(json) as { m: string; d: Record<string, unknown> };
    const matchBits = unpackMatchBitsHex(compact.m);
    const encoded = {
      seq: 0,
      matchBits,
      delta: compact.d,
      fieldCount: matchBits.length,
    };
    return this.decoder.decode(encoded);
  }

  reset(): void {
    this.encoder = new PredictiveDeltaEncoder(this.warmupMessages);
    this.decoder = new PredictiveDeltaDecoder(this.warmupMessages);
    this.encoderReady = false;
    this.messagesSent = 0;
    this.totalBytesOut = 0;
    this.bytesPerMessage = [];
    this.compressionRatios = [];
    this.encodingTimeUs = [];
  }

  getMetrics(): TransportMetrics {
    return {
      transportName: this.name,
      messagesSent: this.messagesSent,
      totalBytesOut: this.totalBytesOut,
      bytesPerMessage: [...this.bytesPerMessage],
      compressionRatios: [...this.compressionRatios],
      encodingTimeUs: [...this.encodingTimeUs],
    };
  }
}
