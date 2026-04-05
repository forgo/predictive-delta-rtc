import type { Scenario } from '../core/types.js';
import { CollaborativeDocScenario } from './collaborative-doc.js';
import { SensorDashboardScenario } from './sensor-dashboard.js';
import { AdversarialScenario } from './adversarial.js';

export { CollaborativeDocScenario } from './collaborative-doc.js';
export { SensorDashboardScenario } from './sensor-dashboard.js';
export { AdversarialScenario } from './adversarial.js';

export function getAllScenarios(): Scenario[] {
  return [
    new CollaborativeDocScenario(),
    new SensorDashboardScenario(),
    new AdversarialScenario(),
  ];
}
