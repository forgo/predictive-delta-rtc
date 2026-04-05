/**
 * GzipTransport — compresses JSON-serialized messages with zlib deflate.
 * A standard general-purpose compression baseline to compare against
 * the predictive delta approach.
 */

import { deflateSync, inflateSync } from 'node:zlib';
import type { TransportCodec, TransportMetrics } from '../core/types.js';

const textEncoder = new TextEncoder();

export class GzipTransport implements TransportCodec {
  readonly name = 'Gzip';

  private messagesSent = 0;
  private totalBytesOut = 0;
  private bytesPerMessage: number[] = [];
  private compressionRatios: number[] = [];
  private encodingTimeUs: number[] = [];

  encode(message: Record<string, unknown>): Uint8Array {
    const start = performance.now();

    const json = JSON.stringify(message);
    const rawBytes = textEncoder.encode(json);
    const compressed = deflateSync(rawBytes);

    const elapsed = (performance.now() - start) * 1000; // ms → µs

    // Track metrics
    const encodedSize = compressed.byteLength;
    this.messagesSent++;
    this.totalBytesOut += encodedSize;
    this.bytesPerMessage.push(encodedSize);
    // Compression ratio: raw size / compressed size (higher = better)
    this.compressionRatios.push(rawBytes.byteLength / encodedSize);
    this.encodingTimeUs.push(elapsed);

    return new Uint8Array(compressed);
  }

  decode(data: Uint8Array): Record<string, unknown> {
    const decompressed = inflateSync(data);
    const json = decompressed.toString('utf-8');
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
