/** Render gate and optional stationary reference; never modifies navigation or camera pose. */
(function () {
  const REFERENCE = 'ar_stability_reference';
  const names = ['ar_navigation_incremental_path', 'ar_navigation_destination',
    'ar_navigation_floor_arrows', 'ar_navigation_leading_arrow',
    'ar_navigation_ribbon', 'ar_navigation_turn_markers', 'ar_navigation_camera_arrow'];
  let debug = new URLSearchParams(window.location?.search || '').get('arStabilityDebug') === '1';
  let reference = null, revision = null, previousVisible = null, previousState = null, lastDraw = null;
  const hiddenMaterials = new WeakMap();
  const hooks = new WeakMap();
  function clear(scene) {
    if (reference) {
      scene.remove(reference);
      reference.traverse(obj => {
        if (obj.isMesh) obj.material?.dispose?.();
      });
    }
    reference = null; revision = null;
  }
  window.FplacesTrailStability = {
    get lastDraw() { return lastDraw; },
    attach(scene) {
      if (!scene || hooks.has(scene)) return;
      const previous = scene.onBeforeRender;
      const gate = this;
      let lastHud = -Infinity, lastKey = null;
      const callback = function (...args) {
        previous?.apply(this, args);
        // Last check before Three.js renders, including meshes added by callbacks.
        const presentation = gate.update(scene, args[2]);
        const nav = window.__fplacesNavigator;
        const key = [presentation?.mode, presentation?.label, presentation?.readiness?.reason, nav?.arrived].join('|');
        if (nav?.getState && (key !== lastKey || performance.now()-lastHud >= 200)) {
          lastKey = key; lastHud = performance.now();
          window.FplacesLiveViewHud?.update?.(nav.getState(), nav, presentation);
        }
      };
      hooks.set(scene, {previous, callback});
      scene.onBeforeRender = callback;
    },
    detach(scene) {
      const hook = scene && hooks.get(scene);
      if (hook && scene.onBeforeRender === hook.callback) scene.onBeforeRender = hook.previous;
      if (scene) hooks.delete(scene);
      if (scene) clear(scene);
    },
    setDebugEnabled(value) { debug = value === true; },
    update(scene, camera = window.__fplacesXrCamera) {
      if (!scene) return;
      const anchor = window.FplacesAnchorEngine?.instance;
      const nav = window.__fplacesNavigator;
      const presentation = window.FplacesArReadiness?.presentation?.();
      const visible = !!(anchor?.isCalibrated && !nav?.arrived &&
        window.FplacesSpatialAlignment?.isVisualTrackingStable?.() &&
        (presentation ? presentation.canRender === true : window.FplacesArReadiness?.get?.().canShowWorldGuidance === true));
      for (const name of names) {
        const group = scene.getObjectByName(name) || camera?.getObjectByName?.(name);
        if (!group) continue;
        // The alternate camera arrow still needs qualified facing. An experimental
        // floor-route registration cannot resurrect its last qualified pose.
        const groupVisible = visible && !(presentation?.mode === 'experimental' && name === 'ar_navigation_camera_arrow');
        group.userData.trackingVisible = groupVisible;
        // Preserve destination/near-camera visibility decisions made elsewhere.
        group.traverse(obj => {
          if (!obj.isMesh) return;
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          materials.forEach(material => {
            if (!material) return;
            if (!groupVisible) {
              if (!hiddenMaterials.has(material)) hiddenMaterials.set(material, material.visible !== false);
              material.visible = false;
            } else if (hiddenMaterials.has(material)) {
              material.visible = hiddenMaterials.get(material);
              hiddenMaterials.delete(material);
            }
          });
        });
      }
      const stateKey = [presentation?.mode, presentation?.readiness?.reason].join('|');
      lastDraw = Object.freeze({timeMs:performance.now(),visible,mode:presentation?.mode ?? 'hidden',
        reason:presentation?.readiness?.reason ?? null, locationReason:presentation?.readiness?.locationReason ?? null,
        headingReason:presentation?.readiness?.headingReason ?? null});
      if (previousVisible !== visible || stateKey !== previousState) {
        window.FplacesTrailDiagnostics?.record?.('tracking-visibility', lastDraw);
        previousVisible = visible;
        previousState = stateKey;
      }
      if (reference && (!anchor?.isCalibrated || anchor.revision !== revision || nav?.arrived)) clear(scene);
      if (!debug) { if (reference) clear(scene); return presentation; }
      if (!window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics?.setEnabled?.(true);
      const first = scene.getObjectByName('ar_navigation_incremental_path')?.children?.[0];
      if (!reference && visible && first) {
        // Deliberately separate from the trail: never updated by route progress.
        reference = window.FplacesFloorArrows.createTrailSegment(window.THREE, {
          x: first.position.x + 1, y: first.position.y, z: first.position.z,
          rotationY: first.rotation.y, kind: 'straight',
        }, 1, 0.6);
        reference.name = REFERENCE;
        reference.traverse(obj => { if (obj.isMesh) obj.material?.color?.setHex?.(0xffc107); });
        scene.add(reference); revision = anchor.revision;
        window.FplacesTrailDiagnostics?.record?.('stationary-reference', {
          anchorRevision: revision, position: { ...reference.position },
        });
      }
      if (reference) reference.visible = visible;
      return presentation;
    },
    reset: clear,
  };
})();
