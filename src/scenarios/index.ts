/**
 * Benchmark scenarios — each generates a deterministic stream of structured
 * messages representing a different real-world workload pattern.
 */
import type { Scenario } from '../core/types.js';
import { CollaborativeDocScenario } from './collaborative-doc.js';
import { SensorDashboardScenario } from './sensor-dashboard.js';
import { AdversarialScenario } from './adversarial.js';

export { CollaborativeDocScenario } from './collaborative-doc.js';
export { SensorDashboardScenario } from './sensor-dashboard.js';
export { AdversarialScenario } from './adversarial.js';

/** Create one instance of every available scenario. */
export function getAllScenarios(): Scenario[] {
  return [
    new CollaborativeDocScenario(),
    new SensorDashboardScenario(),
    new AdversarialScenario(),
  ];
}
