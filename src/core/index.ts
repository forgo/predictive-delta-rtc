/**
 * Core library for Predictive Delta encoding.
 *
 * Public API surface:
 *   - {@link PredictiveDeltaEncoder} / {@link PredictiveDeltaDecoder} — the main encode/decode pair
 *   - {@link SchemaAnalyzer} — warmup analysis and predictor assignment
 *   - Predictor implementations: {@link ConstantPredictor}, {@link LinearPredictor},
 *     {@link CategoricalPredictor}, {@link LastValuePredictor}
 *   - Type definitions: {@link Predictor}, {@link EncodedMessage}, {@link TransportCodec}, etc.
 */
export * from './types.js';
export * from './predictors.js';
export * from './schema-analyzer.js';
export * from './encoder.js';
export * from './decoder.js';
