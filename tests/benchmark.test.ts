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
// Helper: run a scenario through a transport and return total bytes
// ---------------------------------------------------------------------------

function measureTotalBytes(scenario: Scenario, transport: TransportCodec): number {
  for (const scenarioMsg of scenario.generate()) {
    transport.encode(scenarioMsg.data);
  }
  return transport.getMetrics().totalBytesOut;
}

// ---------------------------------------------------------------------------
// Compression quality tests
// ---------------------------------------------------------------------------

describe('Benchmark: compression properties', { timeout: 30_000 }, () => {
  describe('collaborative-doc scenario', () => {
    it('predictive delta achieves better compression than raw JSON', () => {
      const scenario = new CollaborativeDocScenario();
      const rawBytes = measureTotalBytes(new CollaborativeDocScenario(), new RawJsonTransport());
      const pdBytes = measureTotalBytes(new CollaborativeDocScenario(), new PredictiveDeltaTransport());

      expect(
        pdBytes,
        `PredictiveDelta (${pdBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes) on collaborative-doc`,
      ).toBeLessThan(rawBytes);
    });

    it('gzip achieves better compression than raw JSON', () => {
      const rawBytes = measureTotalBytes(new CollaborativeDocScenario(), new RawJsonTransport());
      const gzipBytes = measureTotalBytes(new CollaborativeDocScenario(), new GzipTransport());

      expect(
        gzipBytes,
        `Gzip (${gzipBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes)`,
      ).toBeLessThan(rawBytes);
    });

    it('json-patch achieves better compression than raw JSON', () => {
      const rawBytes = measureTotalBytes(new CollaborativeDocScenario(), new RawJsonTransport());
      const jpBytes = measureTotalBytes(new CollaborativeDocScenario(), new JsonPatchTransport());

      expect(
        jpBytes,
        `JsonPatch (${jpBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes) on collaborative-doc`,
      ).toBeLessThan(rawBytes);
    });
  });

  describe('sensor-dashboard scenario', () => {
    it('predictive delta achieves better compression than raw JSON', () => {
      const rawBytes = measureTotalBytes(new SensorDashboardScenario(), new RawJsonTransport());
      const pdBytes = measureTotalBytes(new SensorDashboardScenario(), new PredictiveDeltaTransport());

      expect(
        pdBytes,
        `PredictiveDelta (${pdBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes) on sensor-dashboard`,
      ).toBeLessThan(rawBytes);
    });

    it('gzip achieves better compression than raw JSON', () => {
      const rawBytes = measureTotalBytes(new SensorDashboardScenario(), new RawJsonTransport());
      const gzipBytes = measureTotalBytes(new SensorDashboardScenario(), new GzipTransport());

      expect(
        gzipBytes,
        `Gzip (${gzipBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes)`,
      ).toBeLessThan(rawBytes);
    });

    it('json-patch achieves better compression than raw JSON', () => {
      const rawBytes = measureTotalBytes(new SensorDashboardScenario(), new RawJsonTransport());
      const jpBytes = measureTotalBytes(new SensorDashboardScenario(), new JsonPatchTransport());

      expect(
        jpBytes,
        `JsonPatch (${jpBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes) on sensor-dashboard`,
      ).toBeLessThan(rawBytes);
    });
  });

  describe('adversarial scenario', () => {
    it('predictive delta degrades gracefully (no worse than 1.5x raw JSON)', () => {
      const rawBytes = measureTotalBytes(new AdversarialScenario(), new RawJsonTransport());
      const pdBytes = measureTotalBytes(new AdversarialScenario(), new PredictiveDeltaTransport());

      expect(
        pdBytes,
        `PredictiveDelta (${pdBytes} bytes) should be no more than 1.5x RawJSON (${rawBytes} bytes) on adversarial`,
      ).toBeLessThanOrEqual(rawBytes * 1.5);
    });

    it('gzip achieves better compression than raw JSON even on adversarial data', () => {
      const rawBytes = measureTotalBytes(new AdversarialScenario(), new RawJsonTransport());
      const gzipBytes = measureTotalBytes(new AdversarialScenario(), new GzipTransport());

      expect(
        gzipBytes,
        `Gzip (${gzipBytes} bytes) should be smaller than RawJSON (${rawBytes} bytes)`,
      ).toBeLessThan(rawBytes);
    });
  });
});
