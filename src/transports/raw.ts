/**
 * RawJsonTransport — baseline transport that sends messages as plain JSON.
 * No compression or delta encoding. Used as the reference point for
 * compression ratio calculations in other transports.
 */

import type { TransportCodec, TransportMetrics } from '../core/types.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class RawJsonTransport implements TransportCodec {
  readonly name = 'RawJSON';

  private messagesSent = 0;
  private totalBytesOut = 0;
  private bytesPerMessage: number[] = [];
  private compressionRatios: number[] = [];
  private encodingTimeUs: number[] = [];

  encode(message: Record<string, unknown>): Uint8Array {
    const start = performance.now();

    const json = JSON.stringify(message);
    const bytes = textEncoder.encode(json);

    const elapsed = (performance.now() - start) * 1000; // ms → µs

    // Track metrics
    this.messagesSent++;
    this.totalBytesOut += bytes.byteLength;
    this.bytesPerMessage.push(bytes.byteLength);
    // Baseline: compression ratio is always 1.0 (raw / raw)
    this.compressionRatios.push(1.0);
    this.encodingTimeUs.push(elapsed);

    return bytes;
  }

  decode(data: Uint8Array): Record<string, unknown> {
    const json = textDecoder.decode(data);
    return JSON.parse(json) as Record<string, unknown>;
  }

  reset(): void {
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
