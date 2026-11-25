/** Event-built route snapshots; progress here affects visuals only. */
(function () {
  const finite = (n) => typeof n === 'number' && Number.isFinite(n);
  function along(nav) {
    return finite(nav?.alongMeters) ? nav.alongMeters : 0;
  }
  function prepare(route) {
    // Entire accepted payload includes version, every interior point and leg metadata.
    // Called on route acceptance, never in the rendering loop.
    const signature = JSON.stringify(route || null);
    const path = (route?.pathCoordinates || []).map(p => ({ ...p }));
    const sections = [];
    let distance = 0;
    let current = null;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const length = window.FplacesGeoMath.segmentHorizontalMeters(a, b);
      const leg = (route?.legs || []).find(l => i >= l.startIndex && i < l.endIndex);
      const legId = leg?.legId ?? a.legId ?? null;
      if (a.floorId !== b.floorId) { current = null; distance += length; continue; }
      if (!current || current.floorId !== a.floorId || current.legId !== legId) {
        current = { id: sections.length, floorId: a.floorId, legId,
          startAlong: distance, endAlong: distance, pathCoordinates: [a], isFinalSection: false };
        sections.push(current);
      }
      current.pathCoordinates.push(b);
      distance += length;
      current.endAlong = distance;
      current.isFinalSection = i === path.length - 2;
    }
    return { signature, sections };
  }
  function select(snapshot, floorId, progress) {
    const candidates = snapshot.sections.filter(s => !floorId || s.floorId === floorId);
    const gap = s => Math.max(s.startAlong - progress, progress - s.endAlong, 0);
    return candidates.reduce((best, s) => !best || gap(s) < gap(best) ||
      (gap(s) === gap(best) && s.startAlong <= progress && s.startAlong > best.startAlong) ? s : best, null);
  }
  function reconcile(previous, navigation, camera) {
    const next = finite(navigation) ? navigation : finite(camera) ? camera : 0;
    // Symmetric deadband: suppress jitter, but allow deliberate reverse travel.
    return finite(previous) && Math.abs(next - previous) < 0.35 ? previous : next;
  }
  /**
   * Where the camera is along the AR route polyline, searched only near `hintAlong`
   * (from `back` metres behind to `ahead` metres ahead), so a zigzag or hairpin that
   * passes close to itself cannot make the result jump to another leg. Returns null
   * when no segment lies in that range or the camera is more than `maxOffset` metres
   * to the side of the route (it is then not walking these arrows).
   */
  function cameraAlong(points, x, z, hintAlong, back = 3, ahead = 8, maxOffset = 3) {
    if (!finite(x) || !finite(z) || !Array.isArray(points) || points.length < 2) return null;
    const lo = Math.max(0, (finite(hintAlong) ? hintAlong : 0) - back);
    const hi = (finite(hintAlong) ? hintAlong : 0) + ahead;
    let accum = 0, best = null, bestD = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len = Math.hypot(abx, abz);
      const start = accum; accum += len;
      if (len < 0.001 || accum < lo || start > hi) continue;
      const tMin = Math.max(0, (lo - start) / len), tMax = Math.min(1, (hi - start) / len);
      let t = ((x - a.x) * abx + (z - a.z) * abz) / (len * len);
      t = Math.max(tMin, Math.min(tMax, t));
      const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
      if (d < bestD) { bestD = d; best = start + t * len; }
    }
    return bestD <= maxOffset ? best : null;
  }
  window.FplacesVisualRouteState = { prepare, select, along, reconcile, cameraAlong };
})();
