import { describe, expect, it } from 'vitest';
import { THREE, runtime } from '../../test-support/ar-runtime';

const pt = (x: number, z: number) => ({ x, y: 0.04, z });
const route = [pt(0, 0), pt(0, -40)];

function atRemaining(remainingM: number) {
  const { c, tick } = runtime();
  const scene = new THREE.Group();
  c.__fplacesNavigator = { _displayAlongPathM: 40 - remainingM };
  c.FplacesIncrementalPath.extend(THREE, scene, route, { cameraX: 0, cameraZ: -(40 - remainingM), alongPathM: 40 - remainingM });
  const marker = scene.getObjectByName('ar_navigation_destination');
  return { c, tick, scene, marker, pin: marker?.userData.pin };
}

describe('AR destination pin', () => {
  it('stands a big red location pin with a white dot on the destination', () => {
    const { marker, pin, c } = atRemaining(5);
    expect(marker.visible).toBe(true);
    expect(marker.position.x).toBeCloseTo(0); expect(marker.position.z).toBeCloseTo(-40);
    const pc = c.FPLACES_AR_CONFIG.destinationPin;
    const [body, dot] = pin.children;
    expect(body.material.map((m: any) => m.color)).toEqual([0xe53935, 0x9e1b1b]);
    expect(dot.material.color).toBe(0xffffff);
    // Teardrop outline: tip at the origin, head reaching the full pin height.
    const points = body.geometry.parameters.shapes.points as Array<{ x: number; y: number }>;
    expect(points[0]).toEqual({ x: 0, y: 0 });
    expect(Math.max(...points.map(p => p.y))).toBeCloseTo(pc.heightM, 2);
    expect(Math.max(...points.map(p => p.x))).toBeCloseTo(pc.headRadiusM, 2);
    expect(pc.heightM).toBeGreaterThanOrEqual(1.2); // Big: about chest height.
    expect(pin.position.y).toBeCloseTo(pc.hoverM);
  });

  it('spins about its vertical axis every frame', () => {
    const { pin, tick, c } = atRemaining(5);
    const perSecond = c.FPLACES_AR_CONFIG.destinationPin.spinDegPerSec * Math.PI / 180;
    tick(50); const start = pin.rotation.y;
    for (let i = 0; i < 10; i++) tick(50);
    expect(pin.rotation.y - start).toBeCloseTo(perSecond * 0.5, 5);
    expect(pin.rotation.x).toBe(0); // Upright: only yaw changes.
  });

  it('stays hidden until the destination is within reveal distance', () => {
    const { marker } = atRemaining(30);
    expect(marker?.visible ?? false).toBe(false);
  });
});
