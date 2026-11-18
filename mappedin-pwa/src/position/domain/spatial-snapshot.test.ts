import { describe, expect, it } from 'vitest';
import { buildSpatialSnapshot } from './spatial-snapshot';
import { qualifiedSpatialFixture } from '../../../test-support/qualified-spatial-fixture';

describe('parent spatial snapshot boundary', () => {
  it('keeps raw, projected, committed and display points separate and never qualifies a route floor', () => {
    const { route } = qualifiedSpatialFixture();
    const raw = { latitude: 6, longitude: 3, accuracy: 12, source: 'gps' as const, timestamp: 1000 };
    const projected = { ...raw, latitude: 6.00001, floorId: 'A', alongPathMeters: 8, offRouteMeters: 5 };
    const committed = { latitude: 6.00002, longitude: 3, floorId: 'A', alongPathMeters: 6 };
    const display = { ...committed, latitude: 6.00003 };
    const snapshot = buildSpatialSnapshot({ route, raw, projected, committed, display, accepted: true });
    expect(snapshot).toMatchObject({ raw, projected: { latitude: projected.latitude, longitude: projected.longitude,
      floorId: 'A', alongPathMeters: 8, offRouteMeters: 5 }, committed, display, qualification: null,
      floor: { floorId: null, provenance: 'route-assumed', confidence: null } });
    expect(snapshot.raw).not.toBe(raw); expect(snapshot.committed).not.toBe(committed);
    expect(snapshot.decision.physicalMovementVerified).toBe(false);
  });
  it('labels catch-up at a persistent raw fix as correction without changing parent progress', () => {
    const { route } = qualifiedSpatialFixture();
    const raw = { latitude: 6, longitude: 3, accuracy: 6, source: 'gps' as const, timestamp: 2000 };
    const committed = { ...raw, floorId: 'A', alongPathMeters: 3.6 };
    const before = structuredClone(committed);
    const snapshot = buildSpatialSnapshot({ route, raw, previousRaw: { ...raw, timestamp: 1000 }, projected: null,
      committed, display: null, accepted: true, committedDeltaMeters: 2.4 });
    expect(snapshot.decision).toEqual({ kind: 'position-correction', committedDeltaMeters: 2.4, physicalMovementVerified: false });
    expect(committed).toEqual(before);
  });
});
