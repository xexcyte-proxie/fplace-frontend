/**
 * Domain: which AR trail chevrons may exist.
 * Pure; no DOM / Three.js.
 *
 * The spawn window (pass/lead gap, arrival clearing) plus the rounded trail
 * path: corners become arcs (buildFilletedPath) and chevron marks are fixed
 * along it (trailMarksOnPath). As the user passes a chevron it leaves the set
 * and the next mark ahead enters.
 * Occupancy (`occupyTrailSlots`) refuses any candidate closer in XZ than
 * minSeparation — stacking is structurally impossible.
 */
(function (root) {
  const DEFAULTS = {
    incrementalPathHorizonM: 16,
    incrementalPathSpacingM: 2,
    incrementalPathMaxVisible: 8,
    incrementalPathPassM: 0.8,
    incrementalPathMinSeparationM: 1,
    arrivalClearRemainingM: 1.8,
    nearFieldSpacingM: 2,
    nearFieldMaxArrows: 8,
    nearFieldArrowScale: 1,
    /** Meters ahead of progress before the first opening chevron may spawn. */
    nearFieldLeadGapM: 2,
  };

  function finiteAlong(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  function num(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  function firstGridMark(fromM, spacingM) {
    const spacing = num(spacingM, 0);
    const from = Math.max(0, num(fromM, 0));
    if (!(spacing > 0)) return from;
    let mark = Math.ceil(from / spacing) * spacing;
    if (mark < from - 1e-9) mark += spacing;
    return mark;
  }

  function resolveTrailSpawnWindow(alongM, totalLen, cfg) {
    const c = cfg || {};
    const along = Math.max(0, num(alongM, 0));
    const total = Math.max(0, num(totalLen, 0));
    const remaining = Math.max(0, total - along);

    const arrivalClearM = num(
      c.arrivalClearRemainingM,
      DEFAULTS.arrivalClearRemainingM,
    );
    const horizonM = num(c.incrementalPathHorizonM, DEFAULTS.incrementalPathHorizonM);
    const spacing = Math.max(
      num(c.incrementalPathSpacingM, DEFAULTS.incrementalPathSpacingM),
      num(c.nearFieldSpacingM, DEFAULTS.nearFieldSpacingM),
    );
    const slotCap = Math.max(
      0,
      Math.min(
        num(c.incrementalPathMaxVisible, DEFAULTS.incrementalPathMaxVisible),
        num(c.nearFieldMaxArrows, DEFAULTS.nearFieldMaxArrows),
      ),
    );
    const passM = Math.max(0, num(c.incrementalPathPassM, DEFAULTS.incrementalPathPassM));
    const nearLead = num(c.nearFieldLeadGapM, DEFAULTS.nearFieldLeadGapM);
    // Preserve old launch configs, but make the uniform scale explicit.
    const nearScale = num(c.trailArrowScale,
      num(c.nearFieldArrowScale, DEFAULTS.nearFieldArrowScale));

    // Same rule as 2D arrival: a brand-new short path is not "arrived".
    const minTravel = Math.min(3, Math.max(arrivalClearM, total * 0.35));
    const clearTrail = remaining < arrivalClearM && along >= minTravel;

    // Opening: keep the first chevron in view, not in the user's face.
    // After that: drop a chevron only once the user has almost reached it.
    const spawnFrom = along + (along < 1 ? nearLead : passM);
    // Candidates run to the full horizon: where tight zigzags drop marks closer than
    // the minimum separation, later marks refill the slots (still capped at slotCap).
    const revealAheadM = horizonM;
    const spawnTo = Math.min(
      Math.max(0, total - 0.2),
      along + revealAheadM,
    );

    const canSpawn =
      !clearTrail && slotCap > 0 && spawnTo > spawnFrom + 0.3 && total > along + 0.6;

    return {
      spacing,
      revealAheadM: clearTrail ? 0 : revealAheadM,
      maxVisible: clearTrail ? 0 : slotCap,
      nearScale: clearTrail ? 1 : nearScale,
      remaining,
      clearTrail,
      spawnFrom: clearTrail ? along : spawnFrom,
      spawnTo: clearTrail ? along : spawnTo,
      canSpawn,
      minSeparationM: num(
        c.incrementalPathMinSeparationM,
        DEFAULTS.incrementalPathMinSeparationM,
      ),
    };
  }

  /**
   * Trail slots follow the SLAM camera on the world path. Map/GPS along is
   * only a fallback — it often sits still while the user walks past the
   * chevrons, which empties the road ahead.
   */
  function resolveTrailAlongM(cameraAlongM, navigatorAlongM) {
    const cam = finiteAlong(cameraAlongM);
    if (cam != null) return Math.max(0, cam);
    const nav = finiteAlong(navigatorAlongM);
    if (nav != null) return Math.max(0, nav);
    return 0;
  }

  /**
   * Exact along-path marks inside the visual horizon. Occupancy may leave
   * fewer slots at hairpins instead of extending the trail beyond the horizon.
   */
  function resolveTrailMarks(alongM, totalLen, cfg) {
    const window = resolveTrailSpawnWindow(alongM, totalLen, cfg);
    const marks = [];
    const candidates = [];
    const total = Math.max(0, num(totalLen, 0));
    if (!window.canSpawn || window.maxVisible <= 0 || !(window.spacing > 0)) {
      return { ...window, marks, candidates };
    }

    // Never refill past the visual horizon, including on hairpins.
    const hardEnd = Math.min(total - 0.2, window.spawnTo);
    let mark = firstGridMark(window.spawnFrom, window.spacing);
    const budget = window.maxVisible * 4;
    while (mark <= hardEnd + 1e-9 && candidates.length < budget) {
      candidates.push(mark);
      if (marks.length < window.maxVisible && mark <= window.spawnTo + 1e-9) {
        marks.push(mark);
      }
      mark += window.spacing;
    }

    return { ...window, marks, candidates };
  }

  /**
   * Keep candidates in path order until `maxVisible`, skipping any whose XZ
   * is closer than `minSepM` to one already kept. Never returns more than cap.
   */
  function occupyTrailSlots(candidates, maxVisible, minSepM, options) {
    const cap = Math.max(0, Math.floor(num(maxVisible, 0)));
    const minSep = Math.max(0, num(minSepM, 0));
    // Optional: arrows this close along the path (next-door arrows on a curve) need
    // only neighbourMinSepM between them.
    const neighbourAlong = Math.max(0, num(options?.neighbourAlongM, 0));
    const neighbourSep = Math.max(0, num(options?.neighbourMinSepM, minSep));
    const kept = [];
    if (!Array.isArray(candidates) || cap === 0) return kept;

    for (let i = 0; i < candidates.length; i++) {
      if (kept.length >= cap) break;
      const c = candidates[i];
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      let clash = false;
      for (let k = 0; k < kept.length; k++) {
        const dx = kept[k].x - c.x;
        const dz = kept[k].z - c.z;
        const near = neighbourAlong > 0 && Number.isFinite(c.alongM) && Number.isFinite(kept[k].alongM)
          && Math.abs(c.alongM - kept[k].alongM) <= neighbourAlong;
        if (Math.hypot(dx, dz) < (near ? neighbourSep : minSep)) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      kept.push(c);
    }
    return kept;
  }

  /**
   * Shape of the AR trail. All of it comes from FPLACES_AR_CONFIG.trailPath;
   * these are fallbacks for a config without it.
   */
  const TRAIL_PATH_DEFAULTS = {
    filletRadiusM: 2,
    maxFilletTurnDeg: 150,
    straightSpacingM: 0.9,
    bendSpacingM: 0.9,
    drawDistanceM: 10,
    maxTiltDeg: 0,
    tiltFullM: 6,
    sideTiltDeg: 90,
    sideOnFromDeg: 50,
    sideOnFullDeg: 60,
    sideViewFromDeg: 25,
    sideViewFullDeg: 40,
    sideTiltFromM: 1.5,
    sideTiltFullM: 4,
    maxChevrons: 32,
    chevronWidthM: 0.7,
    chevronLengthM: 0.4,
  };

  function trailPathConfig(cfg) {
    const given = (cfg && cfg.trailPath) || {};
    const out = {};
    for (const key of Object.keys(TRAIL_PATH_DEFAULTS)) {
      out[key] = num(given[key], TRAIL_PATH_DEFAULTS[key]);
    }
    return out;
  }

  /**
   * The route polyline with every corner replaced by a circular arc (a fillet).
   * Radius is filletRadiusM, made smaller where needed so an arc never takes more
   * than half of either neighbouring segment. Turns sharper than maxFilletTurnDeg
   * (U-turns) keep their corner.
   *
   * Two distances are used: `u` is metres along the original polyline (what 2D
   * navigation and turn instructions use) and `s` is metres along the rounded path
   * (what the chevrons are spaced on). On straight pieces they advance together;
   * across an arc, u's 2d metres map evenly onto the arc's length.
   */
  function buildFilletedPath(points, cfg) {
    const tp = trailPathConfig(cfg);
    const segs = [];
    let u = 0;
    for (let i = 0; i < (Array.isArray(points) ? points.length : 0) - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (![a && a.x, a && a.z, b && b.x, b && b.z].every(Number.isFinite)) return null;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.001) continue;
      segs.push({ index: i, ax: a.x, az: a.z, dirX: dx / len, dirZ: dz / len, len, u0: u });
      u += len;
    }
    if (!segs.length) return null;

    const radius = Math.max(0, tp.filletRadiusM);
    const maxTurn = tp.maxFilletTurnDeg * Math.PI / 180;
    const joints = segs.map(() => null); // joints[j]: corner between segs[j-1] and segs[j]
    for (let j = 1; j < segs.length; j++) {
      const a = segs[j - 1];
      const b = segs[j];
      const turn = Math.acos(Math.max(-1, Math.min(1, a.dirX * b.dirX + a.dirZ * b.dirZ)));
      if (!(radius > 0) || turn < 1e-3 || turn > maxTurn) continue;
      const half = Math.tan(turn / 2);
      const d = Math.min(radius * half, 0.5 * a.len, 0.5 * b.len);
      if (!(d > 1e-3)) continue;
      const cross = a.dirX * b.dirZ - a.dirZ * b.dirX;
      joints[j] = { d, turn, rho: d / half, sign: cross >= 0 ? 1 : -1 };
    }

    const pieces = [];
    let s = 0;
    for (let j = 0; j < segs.length; j++) {
      const seg = segs[j];
      const dIn = joints[j] ? joints[j].d : 0;
      const jn = joints[j + 1];
      const dOut = jn ? jn.d : 0;
      const lineLen = seg.len - dIn - dOut;
      if (lineLen > 1e-6) {
        pieces.push({
          kind: 'straight', u0: seg.u0 + dIn, u1: seg.u0 + seg.len - dOut, s0: s, s1: s + lineLen,
          x0: seg.ax + seg.dirX * dIn, z0: seg.az + seg.dirZ * dIn,
          dirX: seg.dirX, dirZ: seg.dirZ, segmentIndex: seg.index,
        });
        s += lineLen;
      }
      if (jn) {
        const next = segs[j + 1];
        // Arc start, and the unit normal from it toward the centre (inside of the turn).
        const startX = next.ax - seg.dirX * jn.d;
        const startZ = next.az - seg.dirZ * jn.d;
        const nx = -seg.dirZ * jn.sign;
        const nz = seg.dirX * jn.sign;
        const arcLen = jn.rho * jn.turn;
        pieces.push({
          kind: 'curve', u0: seg.u0 + seg.len - jn.d, u1: next.u0 + jn.d, s0: s, s1: s + arcLen,
          cx: startX + nx * jn.rho, cz: startZ + nz * jn.rho, rx: -nx * jn.rho, rz: -nz * jn.rho,
          inX: seg.dirX, inZ: seg.dirZ, sweep: jn.sign * jn.turn, segmentIndex: next.index,
        });
        s += arcLen;
      }
    }
    if (!pieces.length) return null;
    return { pieces, totalU: u, totalS: s };
  }

  function pieceBy(path, key, value) {
    const { pieces } = path;
    // At a joint use the outgoing piece, never point back into the approach.
    for (let i = 0; i < pieces.length; i++) {
      if (value < pieces[i][key + '1']) return pieces[i];
    }
    return pieces[pieces.length - 1];
  }

  /** Original-polyline metres -> rounded-path metres. */
  function pathSAtU(path, uM) {
    const u = Math.max(0, Math.min(path.totalU, num(uM, 0)));
    const p = pieceBy(path, 'u', u);
    const span = p.u1 - p.u0;
    const f = span > 1e-9 ? Math.max(0, Math.min(1, (u - p.u0) / span)) : 0;
    return p.s0 + f * (p.s1 - p.s0);
  }

  /** Rounded-path metres -> original-polyline metres. */
  function pathUAtS(path, sM) {
    const s = Math.max(0, Math.min(path.totalS, num(sM, 0)));
    const p = pieceBy(path, 's', s);
    const span = p.s1 - p.s0;
    const f = span > 1e-9 ? Math.max(0, Math.min(1, (s - p.s0) / span)) : 0;
    return p.u0 + f * (p.u1 - p.u0);
  }

  /** Point and unit tangent (direction of travel) at rounded-path metres `s`. */
  function pathPointAtS(path, sM) {
    const s = Math.max(0, Math.min(path.totalS, num(sM, 0)));
    const p = pieceBy(path, 's', s);
    if (p.kind === 'straight') {
      const t = s - p.s0;
      return { x: p.x0 + p.dirX * t, z: p.z0 + p.dirZ * t, dirX: p.dirX, dirZ: p.dirZ, kind: 'straight', segmentIndex: p.segmentIndex };
    }
    const span = p.s1 - p.s0;
    const phi = p.sweep * (span > 1e-9 ? (s - p.s0) / span : 0);
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    return {
      x: p.cx + p.rx * cos - p.rz * sin,
      z: p.cz + p.rx * sin + p.rz * cos,
      dirX: p.inX * cos - p.inZ * sin,
      dirZ: p.inX * sin + p.inZ * cos,
      kind: 'curve',
      segmentIndex: p.segmentIndex,
    };
  }

  /**
   * Fixed chevron marks (rounded-path metres) for the whole route: about
   * straightSpacingM apart on straight pieces and bendSpacingM apart on arcs,
   * evenly spaced within each piece. Marks are measured from the route start, so
   * a chevron keeps its place in the world as the user walks; the visible window
   * (from the user's position up to drawDistanceM ahead) picks which ones show.
   */
  function trailMarksOnPath(path, cfg) {
    const tp = trailPathConfig(cfg);
    const straight = Math.max(0.05, tp.straightSpacingM);
    const bend = Math.max(0.05, Math.min(tp.bendSpacingM, straight));
    const minGap = 0.5 * bend;
    const marks = [0];
    for (const p of path.pieces) {
      const len = p.s1 - p.s0;
      const n = Math.max(1, Math.round(len / (p.kind === 'curve' ? bend : straight)));
      const step = len / n;
      for (let k = 1; k <= n; k++) {
        const m = Math.round((p.s0 + k * step) * 1e6) / 1e6;
        // A sliver of straight between two arcs must not put two chevrons on top of each other.
        if (m - marks[marks.length - 1] >= minGap) marks.push(m);
      }
    }
    return marks;
  }

  /** Stabilize only slot membership; route reset and arrival bypass this gate. */
  function createMembershipGate() {
    let committed = null, pending = null, since = 0;
    return {
      reset() { committed = null; pending = null; },
      accept(signature, now, delayMs) {
        if (committed == null || !(delayMs > 0)) { committed = signature; pending = null; return true; }
        if (signature === committed) { pending = null; return true; }
        if (signature !== pending) { pending = signature; since = now; return false; }
        if (now - since < delayMs) return false;
        committed = signature; pending = null; return true;
      },
    };
  }

  const api = {
    DEFAULTS,
    createMembershipGate,
    firstGridMark,
    resolveTrailSpawnWindow,
    resolveTrailMarks,
    occupyTrailSlots,
    resolveTrailAlongM,
    TRAIL_PATH_DEFAULTS,
    trailPathConfig,
    buildFilletedPath,
    pathSAtU,
    pathUAtS,
    pathPointAtS,
    trailMarksOnPath,
  };

  root.FplacesIncrementalPathSpawn = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
