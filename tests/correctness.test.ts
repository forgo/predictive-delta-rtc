import { describe, it, expect } from 'vitest';
import {
  RawJsonTransport,
  GzipTransport,
  JsonPatchTransport,
  PredictiveDeltaTransport,
} from '../src/transports/index.js';
import {
  CollaborativeDocScenario,
  SensorDashboardScenario,
  AdversarialScenario,
} from '../src/scenarios/index.js';
import type { Scenario, TransportCodec } from '../src/core/index.js';

// ---------------------------------------------------------------------------
// End-to-end lossless correctness test
//
// For every scenario x transport combination, encode each message, decode it,
// and verify it exactly matches the original.
// ---------------------------------------------------------------------------

function createTransports(): TransportCodec[] {
  return [
    new RawJsonTransport(),
    new GzipTransport(),
    new JsonPatchTransport(),
    new PredictiveDeltaTransport(),
  ];
}

function createScenarios(): Scenario[] {
  return [
    new CollaborativeDocScenario(),
    new SensorDashboardScenario(),
    new AdversarialScenario(),
  ];
}

describe('End-to-end lossless correctness', () => {
  const scenarios = createScenarios();
  const transportFactories = [
    { name: 'RawJSON', create: () => new RawJsonTransport() },
    { name: 'Gzip', create: () => new GzipTransport() },
    { name: 'JsonPatch', create: () => new JsonPatchTransport() },
    { name: 'PredictiveDelta', create: () => new PredictiveDeltaTransport() },
  ];

  for (const scenario of scenarios) {
    describe(`scenario: ${scenario.name}`, () => {
      for (const transportFactory of transportFactories) {
        it(
          `${transportFactory.name} is lossless for all ${scenario.messageCount} messages`,
          { timeout: 30_000 },
          () => {
            const transport = transportFactory.create();

            let messageIndex = 0;
            for (const scenarioMsg of scenario.generate()) {
              const original = scenarioMsg.data;
              const encoded = transport.encode(original);
              const decoded = transport.decode(encoded);

              expect(
                decoded,
                `${scenario.name} / ${transportFactory.name}: message ${messageIndex} should decode to original`,
              ).toEqual(original);

              messageIndex++;
            }

            expect(
              messageIndex,
              `${scenario.name} should have generated ${scenario.messageCount} messages`,
            ).toBe(scenario.messageCount);
          },
        );
      }
    });
  }
});
