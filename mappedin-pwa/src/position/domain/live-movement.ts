import type { FplacesPositionFrame, LiveMotionDecision } from '../types';
import { haversineMeters } from '../../utils/geo-math';
import { isUsableLiveFix } from './live-fix-quality';

// A bounded GPS evidence window, not a speed/distance timer that advances metres.
export const LIVE_MOVEMENT_POLICY = Object.freeze({ version: 1, maxWindowMs: 90_000, maxGapMs: 10_000,
  maxAccuracyMeters: 15, maxWalkMps: 3, minDistinctSteps: 3, minCoherence: .8, minPathEfficiency: .6 });
interface Sample { raw: FplacesPositionFrame; along: number; offRoute: number }
export interface MovementCheckpoint {
  version: 1; along: number; reference: Sample | null; last: Sample | null;
  pathMeters: number; routePathMeters: number; forward: number; reverse: number;
  relocation: { sample: Sample; count: number; since: number } | null;
}
export class LiveMovementPolicy {
  private state: MovementCheckpoint = this.empty(0);
  private empty(along: number): MovementCheckpoint {
    return { version: 1, along, reference: null, last: null, pathMeters: 0, routePathMeters: 0,
      forward: 0, reverse: 0, relocation: null };
  }
  reset(along = 0): void { this.state = this.empty(Math.max(0, along)); }
  checkpoint(): MovementCheckpoint { return structuredClone(this.state); }
  restore(state: MovementCheckpoint): void {
    if (state.version !== 1 || !Number.isFinite(state.along)) throw new Error('Unsupported movement checkpoint');
    this.state = structuredClone(state);
  }
  private rebase(sample: Sample): void {
    this.state = { ...this.empty(this.state.along), reference: sample, last: sample };
  }
  observe(raw: FplacesPositionFrame | null, along: number, offRoute: number, now: number, total: number): LiveMotionDecision {
    const s = this.state, before = s.along;
    let displacement = 0, delta = 0, uncertainty = 0, elapsed = 0;
    const result = (classification: LiveMotionDecision['classification'], reason: string): LiveMotionDecision => ({
      classification, confidence: classification === 'moving' ? 'estimated' : 'unknown', reason,
      observationTimestamp: raw?.timestamp ?? null, acceptedAlongMeters: this.state.along,
      progressDeltaMeters: this.state.along - before, estimatedRouteDisplacementMeters: this.state.along - before,
      physicalMovementVerified: false, rawDisplacementMeters: displacement, projectedDeltaMeters: delta,
      uncertaintyMeters: uncertainty, elapsedSeconds: elapsed, correctionMeters: Number.isFinite(along) ? along - this.state.along : 0,
    });
    if (!raw || !isUsableLiveFix(raw, now) || !Number.isFinite(along) || !Number.isFinite(offRoute))
      return result('uncertain', 'unusable-observation');
    if (raw.accuracy > LIVE_MOVEMENT_POLICY.maxAccuracyMeters) return result('uncertain', 'accuracy-insufficient');
    if (offRoute < 0 || offRoute > Math.max(4, Math.min(8, raw.accuracy))) return result('uncertain', 'cross-track-uncertain');
    const sample = { raw: structuredClone(raw), along, offRoute };
    if (!s.reference || !s.last) { this.rebase(sample); return result('uncertain', 'initial-position-correction'); }
    if (raw.timestamp! <= s.last.raw.timestamp!) return result('uncertain', 'duplicate-or-old-observation');
    if (s.relocation && raw.timestamp! <= s.relocation.sample.raw.timestamp!)
      return result('uncertain', 'duplicate-or-old-observation');
    if (raw.source !== s.last.raw.source || raw.timestamp! - s.last.raw.timestamp! > LIVE_MOVEMENT_POLICY.maxGapMs) {
      this.rebase(sample); return result('uncertain', 'reacquisition-correction');
    }
    const last = s.last;
    displacement = haversineMeters(last.raw, raw);
    const dt = (raw.timestamp! - last.raw.timestamp!) / 1000;
    delta = along - s.reference.along;
    uncertainty = s.reference.raw.accuracy + raw.accuracy;
    elapsed = (raw.timestamp! - s.reference.raw.timestamp!) / 1000;
    const localUncertainty = last.raw.accuracy + raw.accuracy;
    const routeStep = along - last.along;
    const jump = displacement > LIVE_MOVEMENT_POLICY.maxWalkMps * dt + localUncertainty ||
      Math.abs(routeStep) > displacement + localUncertainty;
    if (jump) {
      const relocation = s.relocation;
      if (relocation && haversineMeters(relocation.sample.raw, raw) <= localUncertainty &&
          Math.abs(relocation.sample.along - along) <= localUncertainty) { relocation.count++; relocation.sample = sample; }
      else s.relocation = { sample, count: 1, since: raw.timestamp! };
      if (s.relocation!.count >= 3 && raw.timestamp! - s.relocation!.since >= 2000) {
        this.rebase(sample); return result('uncertain', 'persistent-relocation-correction');
      }
      return result('uncertain', 'implausible-or-topology-jump');
    }
    s.relocation = null;
    // Direction changes start a new evidence window. Old jitter must neither
    // manufacture travel nor suppress a later coherent walk/reversal.
    if ((routeStep > .01 && s.reverse > 0) || (routeStep < -.01 && s.forward > 0)) {
      this.rebase(last);
      return this.observe(raw, along, offRoute, now, total);
    }
    if (elapsed * 1000 > LIVE_MOVEMENT_POLICY.maxWindowMs) {
      this.rebase(sample); return result('uncertain', 'uncertainty-window-expired');
    }
    s.last = sample;
    // Fresh liveness is not a new displacement, including after an interrupted walk.
    if (displacement < .01) return result('stationary', 'no-new-displacement');
    s.pathMeters += displacement; s.routePathMeters += Math.abs(routeStep);
    if (routeStep > .01) s.forward++; else if (routeStep < -.01) s.reverse++;
    if (raw.speedMps === 0) { this.rebase(sample); return result('uncertain', 'reported-stationary'); }
    if (raw.speedMps != null && (!Number.isFinite(raw.speedMps) || raw.speedMps < 0 || raw.speedMps > LIVE_MOVEMENT_POLICY.maxWalkMps)) {
      this.rebase(sample); return result('uncertain', 'reported-speed-implausible');
    }
    // An improved position solution is a correction, not a step.
    if (raw.accuracy < s.reference.raw.accuracy * .6 && Math.abs(delta) <= uncertainty) {
      this.rebase(sample); return result('uncertain', 'accuracy-correction');
    }
    const net = haversineMeters(s.reference.raw, raw);
    const directionCount = delta >= 0 ? s.forward : s.reverse;
    const coherence = s.routePathMeters > 0 ? Math.abs(delta) / s.routePathMeters : 0;
    const efficiency = s.pathMeters > 0 ? net / s.pathMeters : 0;
    if (Math.abs(delta) <= uncertainty || net <= uncertainty) return result('uncertain', 'within-position-uncertainty');
    if (directionCount < LIVE_MOVEMENT_POLICY.minDistinctSteps || coherence < LIVE_MOVEMENT_POLICY.minCoherence || efficiency < LIVE_MOVEMENT_POLICY.minPathEfficiency)
      return result('uncertain', 'inconsistent-displacement');
    if (Math.abs(delta) > s.pathMeters + uncertainty) return result('uncertain', 'route-displacement-not-supported');
    const supported = Math.min(Math.abs(delta), s.pathMeters, LIVE_MOVEMENT_POLICY.maxWalkMps * elapsed);
    s.along = Math.max(0, Math.min(total, before + Math.sign(delta) * supported));
    this.rebase(sample);
    return result('moving', delta > 0 ? 'estimated-forward-progression' : 'estimated-reverse-progression');
  }
}
