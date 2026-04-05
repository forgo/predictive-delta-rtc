import type { Scenario, ScenarioMessage } from '../core/types.js';

/**
 * Simple seeded PRNG (LCG).
 */
class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed & 0x7fffffff;
    if (this.state === 0) this.state = 1;
  }

  next(): number {
    this.state = (this.state * 1664525 + 1013904223) & 0x7fffffff;
    return this.state / 0x80000000;
  }

  /** Approximate Gaussian using Box-Muller (returns one sample). */
  gaussian(mean: number, stddev: number): number {
    const u1 = this.next() || 0.0001;
    const u2 = this.next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * stddev;
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

const WIND_DIRECTIONS = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const ALERT_TYPES = ['none', 'temperature', 'humidity', 'wind', 'pressure'] as const;

/**
 * Simulates 8 IoT sensors reporting data from a weather station.
 *
 * Most sensor values drift by tiny amounts each tick — this is where
 * linear prediction shines because the encoder can extrapolate the
 * trend and only send corrections when the drift deviates.
 */
export class SensorDashboardScenario implements Scenario {
  readonly name = 'sensor-dashboard';
  readonly description =
    'Eight IoT sensors reporting slowly-drifting weather data. Linear predictors should achieve very high compression on the float fields.';
  readonly messageCount = 500;

  *generate(): IterableIterator<ScenarioMessage> {
    const rng = new SeededRandom(42);

    let reportId = 0;
    let timestamp = 1700000000000;

    // Sensor values — all drift slowly
    let temperature = 22.5;
    let humidity = 45.2;
    let pressure = 1013.25;
    let windSpeed = 3.2;
    let windDirection = 180;
    let uvIndex = 5;
    let rainfall = 0.0;
    let visibility = 10.0;

    // Status
    let batteryLevel = 98.5;
    let signalStrength = -67;

    // Track a slow diurnal temperature cycle
    const tempTrend = 0.008; // slight warming trend per tick

    for (let i = 0; i < this.messageCount; i++) {
      reportId++;
      timestamp += 1000; // Fixed 1-second reporting interval

      // --- Sensor drift ---
      // Real sensors have limited precision and often report the same
      // value for multiple consecutive readings.

      // Temperature: changes ~30% of ticks, 1 decimal precision
      if (rng.chance(0.3)) {
        temperature += rng.gaussian(tempTrend, 0.1);
        temperature = Math.round(temperature * 10) / 10;
      }

      // Humidity: changes ~25% of ticks, integer precision
      if (rng.chance(0.25)) {
        humidity += rng.gaussian(-0.003, 0.5);
        humidity = Math.max(15, Math.min(95, Math.round(humidity)));
      }

      // Pressure: changes ~15% of ticks, 1 decimal precision
      if (rng.chance(0.15)) {
        pressure += rng.gaussian(-0.001, 0.1);
        pressure = Math.round(pressure * 10) / 10;
      }

      // Wind speed: more volatile, changes ~40% of ticks
      if (rng.chance(0.4)) {
        windSpeed += rng.gaussian(0, 0.5);
        windSpeed = Math.max(0, Math.round(windSpeed * 10) / 10);
      }

      // Wind direction: changes in discrete chunks, rarely
      if (rng.chance(0.03)) {
        windDirection = rng.pick(WIND_DIRECTIONS);
      }

      // UV index: changes very slowly, integer-ish
      if (rng.chance(0.02)) {
        uvIndex = Math.max(0, Math.min(11, uvIndex + rng.int(-1, 1)));
      }

      // Rainfall: mostly 0, occasionally non-zero (rare events)
      if (rainfall > 0) {
        if (rng.chance(0.7)) {
          // Rain continues at same rate most ticks
          if (rng.chance(0.3)) {
            rainfall += rng.gaussian(0, 0.2);
            rainfall = Math.max(0, Math.round(rainfall * 10) / 10);
          }
        } else {
          rainfall = 0.0;
        }
      } else if (rng.chance(0.015)) {
        rainfall = Math.round((rng.next() * 2 + 0.1) * 10) / 10;
      }

      // Visibility: rarely changes, integer km
      if (rng.chance(0.08)) {
        visibility += rng.gaussian(0, 0.5);
        visibility = Math.max(1, Math.min(20, Math.round(visibility)));
      }

      // --- Status ---
      // Battery drains very slowly — same value for ~20 ticks
      if (rng.chance(0.05)) {
        batteryLevel = Math.max(0, Math.round((batteryLevel - 0.1) * 10) / 10);
      }

      // Signal strength: fluctuates occasionally
      if (rng.chance(0.2)) {
        signalStrength += rng.gaussian(0, 1);
        signalStrength = Math.max(-90, Math.min(-30, Math.round(signalStrength)));
      }

      // --- Alerts (rare) ---
      let alertActive = false;
      let alertType: string = 'none';
      let alertSeverity = 0;

      if (temperature > 35 || temperature < -5) {
        alertActive = true;
        alertType = 'temperature';
        alertSeverity = temperature > 40 ? 3 : 1;
      } else if (windSpeed > 15) {
        alertActive = true;
        alertType = 'wind';
        alertSeverity = windSpeed > 25 ? 3 : 2;
      } else if (rng.chance(0.005)) {
        // Spurious alert
        alertActive = true;
        alertType = rng.pick(ALERT_TYPES.slice(1));
        alertSeverity = 1;
      }

      // Label
      const labels: string[] = [];
      if (rainfall > 0) labels.push('rain');
      if (alertActive) labels.push(`alert:${alertType}`);
      const label =
        labels.length > 0
          ? `report #${reportId} [${labels.join(', ')}]`
          : `report #${reportId}`;

      yield {
        label,
        data: {
          stationId: 'station-north-01',
          reportId,
          timestamp,
          sensors: {
            temperature,
            humidity,
            pressure,
            windSpeed,
            windDirection,
            uvIndex,
            rainfall,
            visibility,
          },
          status: {
            batteryLevel,
            signalStrength,
            firmwareVersion: '2.1.4',
            lastCalibration: '2024-01-15',
          },
          alerts: {
            active: alertActive,
            type: alertType,
            severity: alertSeverity,
          },
        },
      };
    }
  }
}
