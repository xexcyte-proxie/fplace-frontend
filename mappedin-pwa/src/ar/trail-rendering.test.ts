import { describe, expect, it } from 'vitest';
import { THREE, runtime } from '../../test-support/ar-runtime';

const pt = (x: number, z: number) => ({ x, y: 0.04, z });
const straight = [pt(0, 0), pt(0, -40)];
const forward = (yaw: number) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });

 describe('trail geometry and lifecycle', () => {
  it('builds one shared shallow mesh per arrow, with a -Z tip', () => {
    const { c } = runtime();
    const a = c.FplacesFloorArrows.createTrailSegment(THREE, { ...pt(0, -2), rotationY: 0 }, .95, 1);
    const b = c.FplacesFloorArrows.createTrailSegment(THREE, pt(0, -4), .95, 1);
    expect(a.children).toHaveLength(1);
    const mesh = a.children[0];
    expect(mesh.geometry).toBe(b.children[0].geometry);
    expect(mesh.material).not.toBe(b.children[0].material);
    expect(mesh.material.opacity).toBe(.95);
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.geometry.parameters.options.depth).toBe(.018);
    expect(mesh.geometry.parameters.options.bevelEnabled).toBe(false);
    if (mesh.geometry.computeBoundingBox) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      expect(box.max.x - box.min.x).toBeCloseTo(.75);
      expect(box.max.z - box.min.z).toBeCloseTo(.6);
      expect(box.min.z).toBeCloseTo(-.6);
      expect(box.max.y - box.min.y).toBeCloseTo(.018);
    } else {
      const points = mesh.geometry.parameters.shapes.points;
      expect(Math.max(...points.map((p: any) => p.x)) - Math.min(...points.map((p: any) => p.x))).toBe(.75);
      expect(Math.max(...points.map((p: any) => p.y))).toBe(.6);
      expect(mesh.geometry.rotation).toBe(-Math.PI / 2);
    }
  });

  it.each([6, 8])('retains slots and disposes resources with a %i-arrow cap', count => {
    const { c, tick } = runtime({ incrementalPathMaxVisible: count, nearFieldMaxArrows: count });
    const scene = new THREE.Group();
    const route = JSON.stringify(straight);
    const nav = { _displayAlongPathM: 123 };
    c.__fplacesNavigator = nav;
    const extend = (z: number) => c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: z, alongPathM: -z });
    const trail = extend(0);
    expect(trail.children).toHaveLength(count);
    expect(trail.children.map((m: any) => m.scale.x)).toEqual(Array(count).fill(1.3));
    const first = trail.children[0];
    const retained = trail.children[1];
    let disposed = false;
    const mat = first.children[0].material;
    const originalDispose = mat.dispose.bind(mat);
    mat.dispose = () => { disposed = true; originalDispose(); };
    tick();
    expect(retained.children[0].material.opacity).toBeCloseTo(.95);
    extend(-2.1);
    expect(trail.children).toContain(first); // Membership waits for a stable sample.
    tick();
    extend(-2.1);
    expect(trail.children).not.toContain(first);
    expect(trail.children).toContain(retained);
    expect(disposed).toBe(true);
    expect(retained.scale.x).toBe(1.3);
    expect(JSON.stringify(straight)).toBe(route);
    expect(nav._displayAlongPathM).toBe(123);
    let cleanup = 0;
    trail.children.forEach((m: any) => { m.children[0].material.dispose = () => cleanup++; });
    c.FplacesIncrementalPath.dispose(scene);
    expect(cleanup).toBe(count);
    expect(scene.children).toHaveLength(0);
  });

  it('fades near/behind the camera without moving or destroying slots', () => {
    const { c, tick } = runtime();
    const scene = new THREE.Group();
    const camera = { worldToLocal: (v: Vector) => { v.z += 1.5; return v; } };
    const trail = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0, camera });
    const first = trail.children[0];
    tick();
    expect(first.visible).toBe(false);
    expect(first.position.z).toBe(-2);
    camera.worldToLocal = (v: Vector) => { v.z += .9; return v; };
    tick();
    expect(first.visible).toBe(true);
    expect(first.children[0].material.opacity).toBeCloseTo(.475);
    expect(trail.children[0]).toBe(first);
    camera.worldToLocal = (v: Vector) => { v.z = -v.z; return v; };
    tick();
    expect(trail.children.every((m: any) => !m.visible)).toBe(true);
  });

  it('clears trail and disposes destination-owned geometry at the end', () => {
    const { c } = runtime();
    const scene = new THREE.Group();
    const trail = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: -39 });
    expect(trail.children).toHaveLength(0);
    const dest = scene.getObjectByName(c.FplacesIncrementalPath.DESTINATION_GROUP_NAME);
    let disposed = 0;
    dest.children.forEach((m: any) => { m.geometry.dispose = () => disposed++; });
    c.FplacesIncrementalPath.dispose(scene);
    expect(disposed).toBe(4);
  });
});

describe('visual tangent sampling', () => {
  function sample(points: any[], marks: number[]) {
    const { c } = runtime();
    return c.FplacesIncrementalPath.placementsAtMarks(points, marks, .04);
  }
  it('keeps straight arrows on the route including endpoints and repeated points', () => {
    const points = [pt(0, 0), pt(0, 0), pt(0, -5), pt(0, -5)];
    const copy = JSON.stringify(points);
    const samples = sample(points, [0, 2, 5]);
    expect(samples.map((p: any) => p.z)).toEqual([0, -2, -5]);
    samples.forEach((p: any) => expect(forward(p.rotationY).z).toBeCloseTo(-1));
    expect(JSON.stringify(points)).toBe(copy);
    expect(sample([pt(0, 0), pt(0, 0)], [0])).toEqual([]);
  });
  it('blends a gentle bend while leaving the placement on the original polyline', () => {
    const angle = Math.PI / 6;
    const [p] = sample([pt(0, 0), pt(0, -4), pt(4 * Math.sin(angle), -4 - 4 * Math.cos(angle))], [4]);
    expect(p.x).toBe(0);
    expect(p.z).toBe(-4);
    expect(forward(p.rotationY).x).toBeCloseTo(Math.sin(angle / 2));
  });
  it.each([90, 150, 180])('does not cut a %s degree corner', (degrees) => {
    const angle = degrees * Math.PI / 180;
    const samples = sample([pt(0, 0), pt(0, -4), pt(4 * Math.sin(angle), -4 - 4 * Math.cos(angle))], [3.8, 4, 4.2]);
    expect(forward(samples[0].rotationY).x).toBeCloseTo(0);
    expect(forward(samples[1].rotationY).x).toBeCloseTo(Math.sin(angle));
    expect(forward(samples[2].rotationY).z).toBeCloseTo(-Math.cos(angle));
    samples.forEach((p: any) => expect(Number.isFinite(p.rotationY)).toBe(true));
  });
  it('respects the existing configurable yaw offset', () => {
    const { c } = runtime({ arrowHeadingOffsetRad: 0 });
    const [p] = c.FplacesIncrementalPath.placementsAtMarks(straight, [2], .04);
    expect(p.rotationY).toBeCloseTo(Math.PI);
  });
});

describe('requested chevron dimensions', () => {
  it('renders 0.975 m width and 0.78 m length without changing thickness or spacing', () => {
    const { c } = runtime(); const scene = new THREE.Group();
    const trail = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0, alongPathM: 0 });
    const arrow = trail.children[0]; const geometry = arrow.children[0].geometry;
    let width = c.FPLACES_AR_CONFIG.trailArrowWidthM, length = c.FPLACES_AR_CONFIG.trailArrowLengthM;
    let depth = geometry.parameters.options.depth;
    if (geometry.computeBoundingBox) {
      geometry.computeBoundingBox(); const box = geometry.boundingBox;
      width = box.max.x - box.min.x; length = box.max.z - box.min.z; depth = box.max.y - box.min.y;
    }
    expect(width * arrow.scale.x).toBeCloseTo(.975, 6);
    expect(length * arrow.scale.z).toBeCloseTo(.78, 6);
    expect(depth * arrow.scale.y).toBeCloseTo(.018 * 1.12, 6);
    expect(trail.children[1].userData.alongM - arrow.userData.alongM).toBe(2);
  });
});

describe('reversed and camera-close chevron regressions', () => {
  const tipDirection = (arrow: any) => {
    const origin = arrow.children[0].localToWorld(new THREE.Vector3());
    const tip = arrow.children[0].localToWorld(new THREE.Vector3(0, 0, -1));
    const length = Math.hypot(tip.x - origin.x, tip.z - origin.z);
    return { x: (tip.x - origin.x) / length, z: (tip.z - origin.z) / length };
  };

  it('repairs a single reversed arrow without rotating or replacing the other arrows', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const group = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0, alongPathM: 0 });
    const arrows = [...group.children]; const positions = arrows.map(a => ({ ...a.position }));
    arrows[0].rotation.y += Math.PI;
    tick();
    expect(tipDirection(arrows[0]).z).toBeCloseTo(-1);
    expect(group.children).toEqual(arrows);
    expect(arrows.map(a => ({ ...a.position }))).toEqual(positions);
    arrows.slice(1).forEach(a => expect(tipDirection(a).z).toBeCloseTo(-1));
  });

  it('validates the final mesh even when the heading converter supplies a reversed yaw', () => {
    const { c } = runtime(); const scene = new THREE.Group();
    c.FplacesQuaternionAlignment.pathHeadingYawRad = () => Math.PI;
    const group = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0 });
    group.children.forEach((arrow: any) => expect(tipDirection(arrow).z).toBeCloseTo(-1));
  });

  it('checks the body transform and hides unknown directions until route evidence recovers', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const extend = () => c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0 });
    const group = extend(); const arrow = group.children[0];
    arrow.children[0].rotation.y = Math.PI; tick();
    expect(tipDirection(arrow).z).toBeCloseTo(-1);
    arrow.userData.routeDirection = null; tick();
    expect(arrow.visible).toBe(false); expect(arrow.children[0].material.opacity).toBe(0);
    extend(); tick(); expect(arrow.visible).toBe(true); expect(group.children[0]).toBe(arrow);
  });

  it('preserves the opposite direction on the outgoing side of a legitimate U-turn', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const points = [pt(0, 0), pt(0, -6), pt(2, -6), pt(2, 8)];
    const group = c.FplacesIncrementalPath.extend(THREE, scene, points, { cameraX: 0, cameraZ: 0 });
    tick();
    const approach = group.children.filter((arrow: any) => arrow.userData.alongM < 6);
    const outgoing = group.children.filter((arrow: any) => arrow.userData.alongM > 8);
    expect(approach.length).toBeGreaterThan(0); expect(outgoing.length).toBeGreaterThan(0);
    approach.forEach((arrow: any) => expect(tipDirection(arrow).z).toBeCloseTo(-1));
    outgoing.forEach((arrow: any) => expect(tipDirection(arrow).z).toBeCloseTo(1));
  });

  it('omits nonfinite path marks instead of creating an arrow without a direction', () => {
    const { c } = runtime();
    const samples = c.FplacesIncrementalPath.placementsAtMarks(straight, [NaN, Infinity, 2], .04);
    expect(samples).toHaveLength(1); expect(samples[0].alongM).toBe(2);
  });

  it('immediately clears a trail whose route or floor becomes invalid', () => {
    const { c } = runtime(); const scene = new THREE.Group(); const identity = {};
    const extend = (points: any[], floorY = .04) => c.FplacesIncrementalPath.extend(THREE, scene, points, {
      cameraX: 0, cameraZ: 0, geometryIdentity: identity, floorY,
    });
    extend(straight); expect(scene.children.length).toBeGreaterThan(0);
    expect(extend([pt(0, 0), pt(NaN, -40)])).toBeNull(); expect(scene.children).toHaveLength(0);
    extend(straight); expect(scene.children.length).toBeGreaterThan(0);
    expect(extend(straight, NaN)).toBeNull(); expect(scene.children).toHaveLength(0);
  });

  it('keeps more than 10,000 final direction checks forward across seeded routes and injected flips', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    let seed = 719, checks = 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
    const turns = [0, Math.PI / 6, Math.PI / 2, -Math.PI / 2, Math.PI];
    for (let route = 0; route < 1000; route++) {
      const angle = random() * Math.PI * 2, turn = turns[route % turns.length];
      const corner = pt(8 * Math.sin(angle), -8 * Math.cos(angle));
      const points = [pt(0, 0), pt(0, 0), corner, pt(corner.x + 24 * Math.sin(angle + turn), corner.z - 24 * Math.cos(angle + turn))];
      const group = c.FplacesIncrementalPath.extend(THREE, scene, points, { cameraX: 0, cameraZ: 0 });
      for (let frame = 0; frame < 3; frame++) {
        group.children[Math.floor(random() * group.children.length)].rotation.y += Math.PI;
        tick();
        for (const arrow of group.children) {
          const actual = tipDirection(arrow), expected = arrow.userData.routeDirection;
          expect(actual.x * expected.x + actual.z * expected.z).toBeGreaterThan(0);
          checks++;
        }
      }
    }
    expect(checks).toBeGreaterThan(10_000);
  }, 20_000);

  it.each(['tip', 'edge'])('hides the entire arrow when its %s enters the camera margin', part => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const points = part === 'tip' ? [pt(0, 0), pt(0, 40)] : straight;
    const camera = { worldToLocal: (p: any) => { p.z = part === 'tip' ? p.z - 3.1 : p.x - 1.1; return p; } };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, points, { cameraX: 0, cameraZ: 0, camera });
    tick();
    expect(group.children[0].visible).toBe(false);
    expect(group.children[0].children[0].material.opacity).toBe(0);
  });

  it('fades using the closest part of the mesh and restores the same arrow after moving away', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    let cameraZ = 3.86;
    const camera = { worldToLocal: (p: any) => { p.z -= cameraZ; return p; } };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, [pt(0, 0), pt(0, 40)], { cameraX: 0, cameraZ: 0, camera });
    const arrow = group.children[0]; tick();
    expect(arrow.visible).toBe(true);
    expect(arrow.children[0].material.opacity).toBeCloseTo(.95 * (1.08 - .8) / .6);
    cameraZ = 3.1; tick(); expect(arrow.visible).toBe(false);
    cameraZ = 5; tick(); expect(arrow.visible).toBe(true);
    expect(arrow.children[0].material.opacity).toBeCloseTo(.95);
    expect(group.children[0]).toBe(arrow);
    expect(arrow.position.z).toBe(2);
  });

  it.skipIf(!THREE.PerspectiveCamera)('uses real camera transforms for a tilted arrow crossing the near plane', () => {
    const { c, tick } = runtime({ trailMinCameraDepthM: .1, trailCameraFadeM: .1 });
    const scene = new THREE.Group(); const camera = new THREE.PerspectiveCamera(60, 1, .1, 100);
    camera.position.set(0, .5, -1.8); camera.lookAt(0, .04, -4); camera.updateMatrixWorld();
    const group = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: -1.8, alongPathM: 0, camera });
    const arrow = group.children[0];
    // A sideways chevron has its anchor in front but one wing behind the near plane.
    arrow.rotation.y = Math.PI / 3;
    arrow.userData.routeDirection = { x: -Math.sin(Math.PI / 3), z: -Math.cos(Math.PI / 3) };
    tick();
    expect(-camera.worldToLocal(arrow.position.clone()).z).toBeGreaterThan(.1);
    expect(arrow.visible).toBe(false);
    camera.position.z = 1; camera.updateMatrixWorld(); tick();
    expect(arrow.visible).toBe(true);
  });
});

describe('product spacing', () => {
  it('places trail arrows 1.6 m apart with the shipped AR config', async () => {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const context: any = { location: { search: '' }, URLSearchParams, isSecureContext: true };
    context.window = context;
    vm.runInNewContext(readFileSync(new URL('../../../ar-nav/config.js', import.meta.url), 'utf8'), context);
    vm.runInNewContext(readFileSync(new URL('../../../ar-nav/js/incremental-path-spawn.js', import.meta.url), 'utf8'), context);
    const marks = context.FplacesIncrementalPathSpawn.resolveTrailMarks(0, 40, context.FPLACES_AR_CONFIG).marks as number[];
    expect(marks).toHaveLength(6);
    for (let i = 1; i < marks.length; i++) expect(marks[i] - marks[i - 1]).toBeCloseTo(1.6, 6);
  });
});
