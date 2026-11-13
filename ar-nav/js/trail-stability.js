/** Render gate and optional stationary reference; never modifies navigation or camera pose. */
(function () {
  const REFERENCE = 'ar_stability_reference';
  const names = ['ar_navigation_incremental_path', 'ar_navigation_destination',
    'ar_navigation_floor_arrows', 'ar_navigation_leading_arrow',
    'ar_navigation_ribbon', 'ar_navigation_turn_markers'];
  let debug = new URLSearchParams(window.location?.search || '').get('arStabilityDebug') === '1';
  let reference = null, revision = null, previousVisible = null;
  const hiddenMaterials = new WeakMap();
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
    setDebugEnabled(value) { debug = value === true; },
    update(scene) {
      if (!scene) return;
      const anchor = window.FplacesAnchorEngine?.instance;
      const nav = window.__fplacesNavigator;
      const visible = !!(anchor?.isCalibrated && !nav?.arrived &&
        window.FplacesSpatialAlignment?.isVisualTrackingStable?.());
      for (const name of names) {
        const group = scene.getObjectByName(name);
        if (!group) continue;
        group.userData.trackingVisible = visible;
        // Preserve destination/near-camera visibility decisions made elsewhere.
        group.traverse(obj => {
          if (!obj.isMesh) return;
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          materials.forEach(material => {
            if (!material) return;
            if (!visible) {
              if (!hiddenMaterials.has(material)) hiddenMaterials.set(material, material.visible !== false);
              material.visible = false;
            } else if (hiddenMaterials.has(material)) {
              material.visible = hiddenMaterials.get(material);
              hiddenMaterials.delete(material);
            }
          });
        });
      }
      if (previousVisible !== visible) {
        window.FplacesTrailDiagnostics?.record?.('tracking-visibility', { visible });
        previousVisible = visible;
      }
      if (reference && (!anchor?.isCalibrated || anchor.revision !== revision || nav?.arrived)) clear(scene);
      if (!debug) { if (reference) clear(scene); return; }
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
    },
    reset: clear,
  };
})();
