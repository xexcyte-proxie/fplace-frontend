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
    const { chevronWidthM, chevronLengthM } = c.FPLACES_AR_CONFIG.trailPath;
    const depthM = c.FPLACES_AR_CONFIG.trailArrowDepthM;
    expect(mesh.geometry.parameters.options.depth).toBe(depthM);
    expect(mesh.geometry.parameters.options.bevelEnabled).toBe(false);
    if (mesh.geometry.computeBoundingBox) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox;
      expect(box.max.x - box.min.x).toBeCloseTo(chevronWidthM);
      expect(box.max.z - box.min.z).toBeCloseTo(chevronLengthM);
      expect(box.min.z).toBeCloseTo(-chevronLengthM);
      expect(box.max.y - box.min.y).toBeCloseTo(depthM);
    } else {
      const points = mesh.geometry.parameters.shapes.points;
      expect(Math.max(...points.map((p: any) => p.x)) - Math.min(...points.map((p: any) => p.x))).toBeCloseTo(chevronWidthM);
      expect(Math.max(...points.map((p: any) => p.y))).toBeCloseTo(chevronLengthM);
      expect(mesh.geometry.rotation).toBe(-Math.PI / 2);
    }
  });

  it.each([6, 8])('retains slots and recycles meshes with a %i-chevron cap', count => {
    const { c, tick } = runtime({ trailPath: { maxChevrons: count, drawDistanceM: 4 * count } });
    const scene = new THREE.Group();
    const route = JSON.stringify(straight);
    const nav = { _displayAlongPathM: 123 };
    c.__fplacesNavigator = nav;
    const extend = (z: number) => c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: z, alongPathM: -z });
    const trail = extend(0);
    expect(trail.children).toHaveLength(count); // Capped, although the window has room for more.
    // Chevron size comes from trailPath, not a mesh scale.
    expect(trail.children.map((m: any) => m.scale.x)).toEqual(Array(count).fill(1));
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
    // The passed chevron's mesh is reused for the mark entering at the far end:
    // walking neither creates nor disposes meshes.
    expect(trail.children.map((m: any) => m.userData.alongM)).toEqual(Array.from({ length: count }, (_, i) => 4 + 2 * i));
    expect(first.userData.alongM).toBe(2 * count + 2);
    expect(first.position.z).toBe(-(2 * count + 2));
    expect(trail.children).toContain(retained);
    expect(retained.userData.alongM).toBe(4);
    expect(disposed).toBe(false);
    expect(retained.scale.x).toBe(1);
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
    const { trailMinCameraDepthM: minDepth, trailCameraFadeM: fadeM } = c.FPLACES_AR_CONFIG;
    const scene = new THREE.Group();
    // The first chevron's anchor is 2 m ahead; the camera moves up to 0.2 m from it.
    const camera = { worldToLocal: (v: Vector) => { v.z += 1.8; return v; } };
    const trail = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0, camera });
    const first = trail.children[0];
    tick(5000); // Past the fade-in.
    expect(first.visible).toBe(false);
    expect(first.position.z).toBe(-2);
    camera.worldToLocal = (v: Vector) => { v.z += 1.5; return v; };
    tick();
    expect(first.visible).toBe(true);
    const nearest = first.userData.nearestCameraDepthM;
    expect(nearest).toBeGreaterThan(minDepth);
    expect(nearest).toBeLessThan(minDepth + fadeM);
    expect(first.children[0].material.opacity).toBeCloseTo(.95 * (nearest - minDepth) / fadeM);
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
    // Floor ring, plus the pin's body and white dot (nested in the spinning pin group).
    dest.traverse((m: any) => { if (m.isMesh) m.geometry.dispose = () => disposed++; });
    c.FplacesIncrementalPath.dispose(scene);
    expect(disposed).toBe(3);
  });
});

describe('rounded corners', () => {
  function sample(points: any[], marks: number[], overrides: Record<string, unknown> = {}) {
    const { c } = runtime(overrides);
    return c.FplacesIncrementalPath.placementsAtMarks(points, marks, .04);
  }
  const corner = (degrees: number, legM = 4) => {
    const angle = degrees * Math.PI / 180;
    return { angle, points: [pt(0, 0), pt(0, -legM), pt(legM * Math.sin(angle), -legM - legM * Math.cos(angle))] };
  };
  const heading = (p: any) => Math.atan2(forward(p.rotationY).x, -forward(p.rotationY).z);

  it('keeps straight arrows on the route including endpoints and repeated points', () => {
    const points = [pt(0, 0), pt(0, 0), pt(0, -5), pt(0, -5)];
    const copy = JSON.stringify(points);
    const samples = sample(points, [0, 2, 5]);
    expect(samples.map((p: any) => p.z)).toEqual([0, -2, -5]);
    samples.forEach((p: any) => expect(forward(p.rotationY).z).toBeCloseTo(-1));
    expect(JSON.stringify(points)).toBe(copy);
    expect(sample([pt(0, 0), pt(0, 0)], [0])).toEqual([]);
  });

  it.each([30, 90, 150])('replaces a %s degree corner with an arc and turns the chevrons along it', (degrees) => {
    const { angle, points } = corner(degrees);
    // Arc length: radius filletRadiusM (2 m), shortened so it never takes more than half a leg.
    const d = Math.min(2 * Math.tan(angle / 2), 2);
    const rho = d / Math.tan(angle / 2);
    const [mid] = sample(points, [4]);
    // The corner mark sits at the middle of the arc, inside the turn, heading halfway round.
    expect(mid.alongM).toBe(4);
    expect(Math.hypot(mid.x, mid.z + 4)).toBeCloseTo(rho * (1 / Math.cos(angle / 2) - 1));
    expect(mid.x).toBeGreaterThan(0);
    expect(heading(mid)).toBeCloseTo(angle / 2);
    // Chevrons turn step by step across the arc, and are straight outside it.
    const marks = [4 - d - .5, 4 - d / 2, 4, 4 + d / 2, 4 + d + .5];
    const headings = sample(points, marks).map(heading);
    expect(headings[0]).toBeCloseTo(0);
    for (let i = 1; i < headings.length; i++) expect(headings[i]).toBeGreaterThan(headings[i - 1]);
    expect(headings[4]).toBeCloseTo(angle);
  });

  it('keeps the sharp corner of a U-turn (sharper than maxFilletTurnDeg)', () => {
    const { angle, points } = corner(180);
    const samples = sample(points, [3.8, 4, 4.2]);
    expect(forward(samples[0].rotationY).x).toBeCloseTo(0);
    expect(forward(samples[1].rotationY).x).toBeCloseTo(Math.sin(angle));
    expect(forward(samples[2].rotationY).z).toBeCloseTo(-Math.cos(angle));
    samples.forEach((p: any) => expect(Number.isFinite(p.rotationY)).toBe(true));
  });

  it('keeps every corner sharp when filletRadiusM is 0', () => {
    const { angle, points } = corner(90);
    const [before, after] = sample(points, [3.9, 4.1], { trailPath: { filletRadiusM: 0 } });
    expect(before.x).toBe(0);
    expect(heading(before)).toBeCloseTo(0);
    expect(heading(after)).toBeCloseTo(angle);
  });

  it('respects the existing configurable yaw offset', () => {
    const { c } = runtime({ arrowHeadingOffsetRad: 0 });
    const [p] = c.FplacesIncrementalPath.placementsAtMarks(straight, [2], .04);
    expect(p.rotationY).toBeCloseTo(Math.PI);
  });
});

describe('chevron dimensions', () => {
  it('sizes chevrons from trailPath without a mesh scale, keeping fixture spacing', () => {
    const { c } = runtime(); const scene = new THREE.Group();
    const trail = c.FplacesIncrementalPath.extend(THREE, scene, straight, { cameraX: 0, cameraZ: 0, alongPathM: 0 });
    // The piece nearest the user is the solid start triangle; the rest are chevrons.
    const [start, arrow] = trail.children; const geometry = arrow.children[0].geometry;
    expect(start.children[0].geometry).not.toBe(geometry);
    trail.children.slice(2).forEach((m: any) => expect(m.children[0].geometry).toBe(geometry));
    const { chevronWidthM, chevronLengthM } = c.FPLACES_AR_CONFIG.trailPath;
    let width = chevronWidthM, length = chevronLengthM;
    let depth = geometry.parameters.options.depth;
    if (geometry.computeBoundingBox) {
      geometry.computeBoundingBox(); const box = geometry.boundingBox;
      width = box.max.x - box.min.x; length = box.max.z - box.min.z; depth = box.max.y - box.min.y;
    }
    expect(arrow.scale.x).toBe(1);
    expect(width).toBeCloseTo(chevronWidthM, 6);
    expect(length).toBeCloseTo(chevronLengthM, 6);
    expect(depth).toBeCloseTo(c.FPLACES_AR_CONFIG.trailArrowDepthM, 6);
    expect(trail.children[2].userData.alongM - arrow.userData.alongM).toBe(2);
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

  // Camera placed so only the chevron's tip (or wing) is nearer than trailMinCameraDepthM;
  // its anchor is still beyond it.
  it.each([['tip', 2.6], ['edge', .6]] as const)('hides the entire arrow when its %s enters the camera margin', (part, offset) => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const points = part === 'tip' ? [pt(0, 0), pt(0, 40)] : straight;
    const camera = { worldToLocal: (p: any) => { p.z = part === 'tip' ? p.z - offset : p.x - offset; return p; } };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, points, { cameraX: 0, cameraZ: 0, camera });
    tick();
    const anchorDepth = part === 'tip' ? offset - 2 : offset;
    expect(anchorDepth).toBeGreaterThan(c.FPLACES_AR_CONFIG.trailMinCameraDepthM);
    expect(group.children[0].visible).toBe(false);
    expect(group.children[0].children[0].material.opacity).toBe(0);
  });

  it('fades using the closest part of the mesh and restores the same arrow after moving away', () => {
    const { c, tick } = runtime(); const scene = new THREE.Group();
    const { trailMinCameraDepthM: minDepth, trailCameraFadeM: fadeM } = c.FPLACES_AR_CONFIG;
    let cameraZ = 3.05;
    const camera = { worldToLocal: (p: any) => { p.z -= cameraZ; return p; } };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, [pt(0, 0), pt(0, 40)], { cameraX: 0, cameraZ: 0, camera });
    const arrow = group.children[0]; tick(5000); // Past the fade-in.
    expect(arrow.visible).toBe(true);
    const nearest = arrow.userData.nearestCameraDepthM;
    expect(nearest).toBeLessThan(cameraZ - 2); // Nearer than the anchor: the tip leads toward the camera.
    expect(nearest).toBeLessThan(minDepth + fadeM);
    expect(arrow.children[0].material.opacity).toBeCloseTo(.95 * (nearest - minDepth) / fadeM);
    cameraZ = 2.6; tick(); expect(arrow.visible).toBe(false);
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

describe('shipped trail shape', () => {
  async function shipped() {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const context: any = { location: { search: '' }, URLSearchParams, isSecureContext: true };
    context.window = context;
    vm.runInNewContext(readFileSync(new URL('../../../ar-nav/config.js', import.meta.url), 'utf8'), context);
    vm.runInNewContext(readFileSync(new URL('../../../ar-nav/js/incremental-path-spawn.js', import.meta.url), 'utf8'), context);
    return { cfg: context.FPLACES_AR_CONFIG, spawn: context.FplacesIncrementalPathSpawn };
  }

  it('uses 0.7 x 0.4 m chevrons with a lit outline, up to 32, drawn 6.4 m ahead', async () => {
    const { cfg, spawn } = await shipped();
    const tp = spawn.trailPathConfig(cfg);
    expect(tp).toMatchObject({ chevronWidthM: .7, chevronLengthM: .4, maxChevrons: 32, drawDistanceM: 6.4, filletRadiusM: 2 });
    expect(cfg.trailArrowDepthM).toBe(.04);
    expect(cfg.trailOutline).toBe(true);
    // Chevrons in a bend never overlap.
    expect(tp.chevronLengthM).toBeLessThanOrEqual(tp.bendSpacingM);
  });

  it('places chevrons 0.9 m apart on a straight route', async () => {
    const { cfg, spawn } = await shipped();
    const path = spawn.buildFilletedPath([{ x: 0, z: 0 }, { x: 0, z: -40 }], cfg);
    const marks = spawn.trailMarksOnPath(path, cfg) as number[];
    for (let i = 1; i < marks.length; i++) expect(marks[i] - marks[i - 1]).toBeCloseTo(40 / Math.round(40 / .9), 5);
    expect(marks[1] - marks[0]).toBeCloseTo(.9, 1);
  });

  it('shows 4 fewer chevrons ahead than the 10 m trail did', async () => {
    const { cfg, spawn } = await shipped();
    const path = spawn.buildFilletedPath([{ x: 0, z: 0 }, { x: 0, z: -40 }], cfg);
    const marks = spawn.trailMarksOnPath(path, cfg) as number[];
    const within = (m: number) => marks.filter(d => d <= m + 1e-6).length;
    expect(within(10) - within(spawn.trailPathConfig(cfg).drawDistanceM)).toBe(4);
  });
});
