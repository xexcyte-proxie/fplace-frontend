/**
 * Physical Walk Demo only: decides "is the user walking right now?" from the
 * accelerometer. GPS still measures how far; this only gates whether any of
 * that distance may be committed, so a stationary phone never advances.
 */
export type MotionStatus = 'unavailable' | 'waiting' | 'still' | 'stepping';
export interface StepGate {
  status(now: number): MotionStatus;
  /** Steps that belong to a walking chain (a lone bump never counts). */
  readonly walkedSteps?: number;
  /** Called on every counted step so the dot can move immediately. */
  onStep?: (() => void) | null;
}

export const STEP_TUNING = Object.freeze({
  /** Walking ends this long after the last detected step. */
  idleMs: 1200,
  /** Consecutive steps further apart than this restart the chain. */
  maxStepIntervalMs: 2000,
  /** Faster than ~4 steps/s is shaking, not walking. */
  minStepIntervalMs: 250,
  /** A single bump is not walking. */
  stepsToStart: 2,
  /**
   * Step peak: smoothed magnitude this far above the gravity baseline (m/s²).
   * Estimate from one phone test: walking with the phone held up for AR peaked at
   * ~0.5–1.0 m/s² (below the old 1.2); standing still stayed under ~0.4.
   */
  riseMps2: 0.7,
  /** Re-arm once the signal falls back to the baseline. */
  fallMps2: 0,
  /** Gravity/baseline tracker (slow) and signal smoother (fast), per sample. */
  baselineAlpha: 0.02,
  smoothAlpha: 0.3,
});
export type StepTuning = { readonly [K in keyof typeof STEP_TUNING]: number };

type MotionCtor = { requestPermission?: () => Promise<string> };

export class StepDetector implements StepGate {
  private baseline: number | null = null;
  private smooth = 0;
  private armed = true;
  private lastStepAt: number | null = null;
  private chain = 0;
  private sensorSeen = false;
  /** iOS answered the Motion & Fitness request with "denied": no step data will come. */
  private denied = false;
  private detach: (() => void) | null = null;
  steps = 0;
  walkedSteps = 0;
  onStep: (() => void) | null = null;
  /** Diagnostics sink; never affects detection. */
  onEvent: ((type: string, data: Record<string, unknown>) => void) | null = null;
  private window = { start: 0, samples: 0, maxDynamic: 0, steps: 0 };
  private emit(type: string, data: Record<string, unknown>): void {
    try { this.onEvent?.(type, data); } catch { /* Diagnostics must never break detection. */ }
  }

  constructor(private readonly clock: () => number = () => Date.now(), private readonly tuning: StepTuning = STEP_TUNING) {}

  static supported(): boolean {
    return typeof window !== 'undefined' && typeof DeviceMotionEvent !== 'undefined';
  }

  /** Feed one accelerometer sample (including gravity). Returns true when a step is detected. */
  sample(x: number, y: number, z: number, now = this.clock()): boolean {
    if (![x, y, z].every(Number.isFinite)) return false;
    if (!this.sensorSeen) { this.emit('motion.sensor-ready', {}); this.window = { start: now, samples: 0, maxDynamic: 0, steps: 0 }; }
    this.sensorSeen = true;
    const t = this.tuning;
    const w = this.window; w.samples++;
    if (now - w.start >= 5000) {
      // Sensor health and signal strength: compare maxDynamicMps2 with riseMps2 when tuning.
      this.emit('motion.window', { samplesPerSecond: w.samples * 1000 / (now - w.start), maxDynamicMps2: w.maxDynamic,
        windowSteps: w.steps, walkedSteps: this.walkedSteps, riseMps2: t.riseMps2 });
      this.window = { start: now, samples: 0, maxDynamic: 0, steps: 0 };
    }
    const magnitude = Math.hypot(x, y, z);
    if (this.baseline == null) { this.baseline = magnitude; this.smooth = magnitude; return false; }
    this.smooth += (magnitude - this.smooth) * t.smoothAlpha;
    this.baseline += (magnitude - this.baseline) * t.baselineAlpha;
    const dynamic = this.smooth - this.baseline;
    if (dynamic > this.window.maxDynamic) this.window.maxDynamic = dynamic;
    if (!this.armed) {
      if (dynamic <= t.fallMps2) this.armed = true;
      return false;
    }
    if (dynamic < t.riseMps2) return false;
    this.armed = false;
    if (this.lastStepAt != null && now - this.lastStepAt < t.minStepIntervalMs) {
      this.emit('step.ignored', { reason: 'faster-than-walking', intervalMs: now - this.lastStepAt, peakMps2: dynamic });
      return false;
    }
    const intervalMs = this.lastStepAt == null ? null : now - this.lastStepAt;
    this.chain = this.lastStepAt != null && now - this.lastStepAt <= t.maxStepIntervalMs ? this.chain + 1 : 1;
    this.lastStepAt = now; this.steps++;
    // The chain's opening steps are credited once it proves to be walking.
    const credited = this.chain === this.tuning.stepsToStart ? this.chain : this.chain > this.tuning.stepsToStart ? 1 : 0;
    if (credited) this.walkedSteps += credited;
    this.window.steps++;
    this.emit('step.detected', { chain: this.chain, intervalMs, peakMps2: dynamic, credited, walkedSteps: this.walkedSteps,
      reason: credited ? 'walking-chain' : 'awaiting-second-step' });
    if (credited) this.onStep?.();
    return true;
  }

  status(now = this.clock()): MotionStatus {
    if (!this.sensorSeen) return !this.denied && (this.detach || StepDetector.supported()) ? 'waiting' : 'unavailable';
    return this.lastStepAt != null && now - this.lastStepAt <= this.tuning.idleMs &&
      this.chain >= this.tuning.stepsToStart ? 'stepping' : 'still';
  }

  /** Listen to devicemotion. On iOS, permission is requested now and again on the next tap. */
  attach(target: Window = window): () => void {
    this.stop();
    const onMotion = (event: DeviceMotionEvent) => {
      const a = event.accelerationIncludingGravity;
      if (a && a.x != null && a.y != null && a.z != null) this.sample(a.x, a.y, a.z);
    };
    const ctor = (typeof DeviceMotionEvent === 'undefined' ? undefined : DeviceMotionEvent) as MotionCtor | undefined;
    const request = () => {
      void ctor?.requestPermission?.()
        .then(permission => { if (permission === 'denied') this.denied = true; this.emit('motion.permission', { permission }); })
        .catch((error: unknown) => this.emit('motion.permission', { permission: 'error', message: String(error).slice(0, 200) }));
    };
    const onTap = () => { if (!this.sensorSeen) request(); };
    target.addEventListener('devicemotion', onMotion);
    this.emit('motion.attach', { permission: typeof ctor?.requestPermission === 'function' ? 'requires-request' : 'not-required' });
    if (typeof ctor?.requestPermission === 'function') {
      request();
      target.addEventListener('pointerup', onTap);
    }
    this.detach = () => {
      target.removeEventListener('devicemotion', onMotion);
      target.removeEventListener('pointerup', onTap);
    };
    return () => this.stop();
  }

  stop(): void {
    this.detach?.(); this.detach = null;
    this.baseline = null; this.smooth = 0; this.armed = true;
    this.lastStepAt = null; this.chain = 0; this.sensorSeen = false; this.denied = false;
    this.steps = 0; this.walkedSteps = 0;
  }
}
