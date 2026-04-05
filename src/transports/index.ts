/**
 * Transport codecs — each implements the same {@link TransportCodec} interface
 * with `encode()` / `decode()` methods, enabling fair apples-to-apples
 * bandwidth comparison across compression strategies.
 */
export { RawJsonTransport } from './raw.js';
export { GzipTransport } from './gzip.js';
export { JsonPatchTransport } from './json-patch.js';
export { PredictiveDeltaTransport } from './predictive-delta.js';
