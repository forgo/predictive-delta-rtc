/**
 * JsonPatchTransport — uses RFC 6902 JSON Patch to send incremental diffs
 * between consecutive messages. The first message is sent in full; subsequent
 * messages are transmitted as a JSON Patch array computed from the previous
 * message state.
 */

import jsonpatch from 'fast-json-patch';
const { compare, applyPatch } = jsonpatch;
import type { TransportCodec, TransportMetrics } from '../core/types.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Deep clone via structured clone (or JSON round-trip as fallback). */
function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export class JsonPatchTransport implements TransportCodec {
  readonly name = 'JSONPatch';

  // Encoder / decoder state: the previous message for diffing
  private encoderPrev: Record<string, unknown> | null = null;
  private decoderPrev: Record<string, unknown> | null = null;

  private messagesSent = 0;
  private totalBytesOut = 0;
  private bytesPerMessage: number[] = [];
  private compressionRatios: number[] = [];
  private encodingTimeUs: number[] = [];

  encode(message: Record<string, unknown>): Uint8Array {
    const start = performance.now();

    // Measure raw JSON size for compression ratio
    const rawJson = JSON.stringify(message);
    const rawSize = textEncoder.encode(rawJson).byteLength;

    let payload: string;

    if (this.encoderPrev === null) {
      // First message: send the full object
      payload = rawJson;
    } else {
      // Subsequent messages: compute a JSON Patch from previous → current
      const patch = compare(this.encoderPrev, message);
      payload = JSON.stringify(patch);
    }

    // Store current message as previous for next diff (deep clone to avoid mutation)
    this.encoderPrev = deepClone(message);

    const bytes = textEncoder.encode(payload);
    const elapsed = (performance.now() - start) * 1000; // ms → µs

    // Track metrics
    this.messagesSent++;
    this.totalBytesOut += bytes.byteLength;
    this.bytesPerMessage.push(bytes.byteLength);
    this.compressionRatios.push(rawSize / bytes.byteLength);
    this.encodingTimeUs.push(elapsed);

    return bytes;
  }

  decode(data: Uint8Array): Record<string, unknown> {
    const json = textDecoder.decode(data);
    const parsed = JSON.parse(json);

    if (this.decoderPrev === null) {
      // First message: store as-is
      this.decoderPrev = deepClone(parsed) as Record<string, unknown>;
      return parsed as Record<string, unknown>;
    }

    // Subsequent messages: apply patch to a deep clone of previous state
    const base = deepClone(this.decoderPrev);
    const result = applyPatch(base, parsed, /* validate */ true, /* mutate */ false);
    const reconstructed = result.newDocument as Record<string, unknown>;

    // Store the reconstructed message for next patch application
    this.decoderPrev = deepClone(reconstructed);

    return reconstructed;
  }

  reset(): void {
    this.encoderPrev = null;
    this.decoderPrev = null;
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
