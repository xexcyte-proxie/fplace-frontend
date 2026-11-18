/**
 * AR navigation HUD - matches design spec (instruction card + bottom sheet).
 */
(function () {
  /** Match PWA `WALKING_SPEED_MPS` so map sheet and AR HUD agree on ETA. */
  const WALK_MPS = 1.4;

  function symbolHtml(name, sizeClass) {
    const size = sizeClass || 'lv-sym-sm';
    const svg = window.FplacesUiIcons?.svg?.(name, size) || '';
    return `<span class="lv-icon ${size}" data-lv-icon="${name}" aria-hidden="true">${svg}</span>`;
  }

  function formatDistance(meters) {
    if (meters == null || Number.isNaN(meters)) return { value: '', unit: '' };
    const m = Math.max(0, meters);
    if (m >= 1000) return { value: (m / 1000).toFixed(1), unit: 'km' };
    if (m >= 160) return { value: (m / 1609).toFixed(1), unit: 'mi' };
    if (m >= 100) return { value: String(Math.round(m / 10) * 10), unit: 'm' };
    if (m >= 10) return { value: String(Math.round(m)), unit: 'm' };
    if (m < 3) return { value: 'Now', unit: '' };
    return { value: m.toFixed(0), unit: 'm' };
  }

  function formatDistanceLine(meters) {
    const f = formatDistance(meters);
    if (!f.value) return '';
    if (f.unit) return `${f.value} ${f.unit}`;
    return f.value;
  }

  function formatDistanceCompact(meters) {
    if (meters == null || !Number.isFinite(meters)) return '-';
    const m = Math.max(0, meters);
    if (m >= 1000) return `${(m / 1000).toFixed(1)}km`;
    return `${Math.round(m)}m`;
  }

  function formatEta(meters) {
    if (meters == null || !Number.isFinite(meters)) return '-';
    const seconds = Math.max(0, meters / WALK_MPS);
    if (seconds < 60) return '< 1 min';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return rem ? `${hours} hr ${rem} min` : `${hours} hr`;
  }

  function formatArriveTime(meters) {
    if (meters == null || !Number.isFinite(meters)) return '-';
    const seconds = Math.max(0, meters / WALK_MPS);
    const arrive = new Date(Date.now() + seconds * 1000);
    const hours = arrive.getHours();
    const mins = arrive.getMinutes().toString().padStart(2, '0');
    const h12 = hours % 12 || 12;
    return `${h12}:${mins}`;
  }

  function titleCase(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function buildDestinationMeta(state, route, destName) {
    const parts = [];
    const name = destName || '';

    const gateMatch = name.match(/\bgate\s+[a-z0-9]+\b/i);
    if (gateMatch) parts.push(titleCase(gateMatch[0]));

    const sectionMatch = name.match(/\bsection\s+\d+\b/i);
    if (sectionMatch && !gateMatch) parts.push(titleCase(sectionMatch[0]));

    const floorId = route?.destination?.floorId;
    const floors = route?.floors || [];
    const destFloor = floors.find((f) => f.id === floorId);
    const level =
      route?.destinationFloorName ||
      destFloor?.name ||
      state?.floorLabel ||
      '';
    if (level) {
      const normalized = /^level\s/i.test(level) ? level : `Level ${level.replace(/^l/i, '')}`;
      parts.push(titleCase(normalized));
    }

    const aisleMatch = name.match(/\baisle\s+\d+\b/i);
    if (aisleMatch) {
      parts.push(titleCase(aisleMatch[0]));
    } else if (route?.destinationAreaHint) {
      parts.push(route.destinationAreaHint);
    }

    return parts.length ? parts.join(' · ') : '-';
  }

  function instructionLabel(primary) {
    const label = primary?.label || 'Follow route';
    return label;
  }

  function distancePhrase(meters) {
    const line = formatDistanceLine(meters);
    if (!line || line === 'Now') return line;
    return `for ${line}`;
  }

  function setNavigating(active) {
    document.body.classList.toggle('lv-active', active);
  }

  function setScanOverlay(visible, message) {
    const overlay = document.getElementById('scan-overlay');
    const copy = document.getElementById('scan-copy');
    if (!overlay) return;
    overlay.classList.toggle('hidden', !visible);
    if (copy && message) copy.textContent = message;
    setNavigating(!visible);
  }

  function setTrackingMode(mode, detail, currentPresentation) {
    const badge = document.getElementById('tracking-mode-badge');
    const label = document.getElementById('tracking-mode-label');
    if (!badge || !label) return;
    // Engine startup and compass callbacks cannot declare navigation ready.
    const presentation = currentPresentation || window.FplacesArReadiness?.presentation?.();
    if (presentation) {
      detail = presentation.trackingLabel;
      mode = presentation.mode === 'qualified' ? 'slam' : 'slam-loading';
    }

    if (window.FplacesCameraStart?.isAwaiting?.()) {
      badge.classList.add('hidden');
      return;
    }

    if (mode === 'slam' || mode === 'compass') {
      window.__fplacesArMode = mode === 'compass' ? 'slam' : mode;
    }

    if (mode === 'slam-loading') {
      label.textContent = detail || 'Starting AR…';
      badge.className = 'lv-mode-badge lv-mode-badge--loading';
      badge.classList.remove('hidden');
      return;
    }

    if (mode === 'compass') {
      label.textContent = 'Camera active';
      badge.className = 'lv-mode-badge';
      badge.classList.remove('hidden');
      return;
    }

    label.textContent = detail || 'Camera active';
    badge.className = 'lv-mode-badge';
    badge.classList.remove('hidden');
  }

  let arrivalConfirmed = false;
  let alignmentFeedback = null;
  let lastAnnouncement = null;
  function toggleClass(element, name, on) {
    if (element && element.classList.contains(name) !== on) element.classList.toggle(name, on);
  }
  function showArrivalCard(show) {
    const card = document.getElementById('arrival-card');
    if (!card) return;
    const wasVisible = !card.classList.contains('hidden');
    toggleClass(card, 'hidden', !show);
    const ariaHidden = show ? 'false' : 'true';
    if (card.getAttribute('aria-hidden') !== ariaHidden) card.setAttribute('aria-hidden', ariaHidden);
    if (show && !wasVisible) document.getElementById('arrival-ok-btn')?.focus?.({ preventScroll: true });
  }
  function syncArrivalPresentation() {
    showArrivalCard(arrivalConfirmed && !document.body.classList.contains('lv-minimized'));
  }
  function updateArrival(state, route) {
    arrivalConfirmed = !!(state?.arrived && route);
    toggleClass(document.body, 'lv-arrived', arrivalConfirmed);
    if (arrivalConfirmed) {
      const verified = window.FplacesArReadiness?.get?.().arrivalPresentation === 'arrived';
      const title = document.getElementById('arrival-dialog-title');
      const copy = document.getElementById('arrival-copy');
      if (title) title.textContent = verified ? "You've arrived" : 'Route complete';
      if (copy) copy.textContent = verified ? "You've reached your destination." : 'Confirm your destination on the map.';
      const name = String(state.destinationName || route.destinationName || '').trim();
      const text = name && name !== 'End point' && name !== 'Destination' ? name : 'Your destination';
      const destination = document.getElementById('arrival-dest');
      if (destination && destination.textContent !== text) destination.textContent = text;
    }
    syncArrivalPresentation();
    return arrivalConfirmed;
  }

  window.FplacesLiveViewHud = {
    setTrackingMode,
    syncPresentation: syncArrivalPresentation,
    showAlignmentFeedback(message, isError = false) {
      if (arrivalConfirmed) return;
      alignmentFeedback = { message, isError, until: Date.now() + 8000 };
      const statusEl = document.getElementById('status');
      statusEl?.setAttribute('role', 'status');
      this.setStatus(message, isError);
      this.showAlignmentPrompt();
    },
    showAlignmentPrompt() {
      const nav = window.__fplacesNavigator;
      if (nav) this.update(nav.getState?.(), nav);
    },

    update(state, navigator, renderPresentation) {
      const liveNav = document.getElementById('live-nav');
      const statusEl = document.getElementById('status');
      const tripFooter = document.getElementById('trip-footer');
      const offPathEl = document.getElementById('offPath');
      const arrivalCard = document.getElementById('arrival-card');
      const clearAlignment = () => window.FplacesSpatialAlignment?.setFindingDirection?.(false);
      if (!liveNav) { clearAlignment(); return; }

      const route = navigator?.route;
      if (updateArrival(state, route)) {
        clearAlignment();
        for (const id of ['live-nav', 'trip-footer', 'status', 'offPath', 'scan-overlay']) toggleClass(document.getElementById(id), 'hidden', true);
        toggleClass(document.body, 'lv-active', false);
        return;
      }
      if (!state || !route) {
        clearAlignment();
        liveNav.classList.add('hidden');
        tripFooter?.classList.add('hidden');
        arrivalCard?.classList.add('hidden');
        setNavigating(false);
        return;
      }

      if (
        window.FplacesCameraStart?.isAwaiting?.() ||
        !window.FplacesCameraStart?.isStarted?.()
      ) {
        clearAlignment();
        liveNav.classList.add('hidden');
        tripFooter?.classList.add('hidden');
        arrivalCard?.classList.add('hidden');
        setNavigating(false);
        return;
      }

      setScanOverlay(false);

      const presentation = renderPresentation || window.FplacesArReadiness?.presentation?.();
      const spatialReadiness = presentation?.readiness || window.FplacesArReadiness?.get?.();
      const deviceHeading = window.FplacesOrientationCompass?.getDeviceHeading?.() ?? null;
      const guidance = navigator?.getLiveGuidance?.(deviceHeading, spatialReadiness) || {};
      const readinessLabel = guidance.initializing ? (guidance.routeReady ? 'Camera active' : 'Starting AR…')
        : guidance.acquiring ? 'Finding location…'
        : guidance.uncertain && !guidance.requiresAlignment ? 'Map guidance available'
        : window.FplacesSpatialAlignment?.isVisualTrackingStable && !window.FplacesSpatialAlignment.isVisualTrackingStable() ? 'Starting AR…'
        : window.FplacesAnchorEngine && !window.FplacesAnchorEngine.isCalibrated ? 'Placing arrows…'
        : 'Camera active';
      const readinessState = spatialReadiness
        ? window.FplacesSpatialContract?.guidanceState?.(spatialReadiness, navigator?._guidanceParentStatus) : null;
      const truthfulLabel = spatialReadiness?.canShowWorldGuidance ? 'AR guidance ready'
        : readinessState?.trackingLabel || 'Map guidance available';
      setTrackingMode(spatialReadiness?.canShowWorldGuidance ? 'slam' : 'slam-loading', spatialReadiness ? truthfulLabel : readinessLabel, presentation);
      const requiresAlignment = presentation ? presentation.requiresAlignment === true : spatialReadiness
        ? spatialReadiness.reason === 'registration-required' && spatialReadiness.canCalibrate === true
        : guidance.requiresAlignment === true;
      const blockedByEvidence = spatialReadiness && !spatialReadiness.canGiveNavigationInstruction && !state.arrived && !guidance.arrivalCandidate;
      const primary = presentation?.group === 'experimental' ? {label:presentation.label,symbol:'science'}
        : requiresAlignment ? { label: 'Align the route', symbol: 'explore' }
        : blockedByEvidence && readinessState ? {label:readinessState.label,symbol:'explore'} : guidance.primary || { label: 'Follow route', symbol: 'straight' };
      toggleClass(liveNav, 'lv-instruction-card--alignment', !!requiresAlignment);
      window.FplacesSpatialAlignment?.setFindingDirection?.(!!requiresAlignment);
      if (requiresAlignment && !document.getElementById('fplaces-calibrate-btn')) {
        window.FplacesArCalibrationUi?.inject?.();
      }

      const destName = state.destinationName || route.destinationName || 'Destination';
      const remainingTotal =
        state.distanceRemainingMeters ??
        navigator?.distanceRemainingToDestinationMeters?.() ??
        route.distanceMeters;

      setNavigating(true);
      arrivalCard?.classList.add('hidden');
      arrivalCard?.setAttribute('aria-hidden', 'true');
      liveNav.classList.remove('hidden');
      tripFooter?.classList.remove('hidden');
      const alignmentRequest = window.FplacesAlignmentRequest;
      if (alignmentFeedback && Date.now() >= alignmentFeedback.until) alignmentFeedback = null;
      // Navigation feedback belongs to the primary card, avoiding another overlay.
      statusEl?.classList.add('hidden');

      const turnIconEl = document.getElementById('turn-icon');
      const turnTextEl = document.getElementById('turn-text');
      const distBar = document.getElementById('distance-bar');
      const isStraight = primary.symbol === 'straight' || /straight/i.test(primary.label || '');

      if (turnIconEl) {
        const icon = isStraight ? 'arrow_upward' : primary.symbol;
        if (turnIconEl.dataset.icon !== icon) {
          turnIconEl.dataset.icon = icon;
          turnIconEl.innerHTML = symbolHtml(icon, 'lv-sym-lg');
        }
      }

      if (turnTextEl && distBar) {
        const label = instructionLabel(primary);
        if (turnTextEl.textContent !== label) turnTextEl.textContent = label;
        const detail = alignmentRequest?.pending ? alignmentRequest.message
          : alignmentFeedback ? alignmentFeedback.message
          : presentation?.group === 'experimental' ? presentation.message
          : requiresAlignment ? 'Hold steady at your verified location, then tap Align route'
          : blockedByEvidence && readinessState ? readinessState.message : guidance.distanceLabel || '';
        if (distBar.textContent !== detail) distBar.textContent = detail;
        const coaching = document.getElementById('device-coaching');
        if (coaching) {
          const message = guidance.alignmentPrompt || '';
          coaching.hidden = !message;
          if (coaching.textContent !== message) coaching.textContent = message;
        }
        const announcementKey = `${primary.symbol}|${spatialReadiness?.reason || ''}|${guidance.uncertain ? primary.label : ''}|${alignmentFeedback?.message || ''}|${alignmentRequest?.pending ? alignmentRequest.message : ''}`;
        if (lastAnnouncement !== announcementKey) {
          lastAnnouncement = announcementKey;
          const announcement = document.getElementById('lv-announcement');
          if (announcement) announcement.textContent = `${label}. ${guidance.uncertain || alignmentFeedback || alignmentRequest?.pending ? detail : ''}`;
        }
      }

      const tripDistEl = document.getElementById('trip-dist');
      if (tripDistEl) {
        const remaining =
          state.hasPosition && remainingTotal != null
            ? remainingTotal
            : route.distanceMeters;
        tripDistEl.textContent =
          remaining != null ? formatDistanceCompact(remaining) : '-';
      }

      const tripEtaEl = document.getElementById('trip-eta');
      if (tripEtaEl) {
        tripEtaEl.textContent = formatEta(remainingTotal);
      }

      const tripArriveEl = document.getElementById('trip-arrive');
      if (tripArriveEl) {
        tripArriveEl.textContent = formatArriveTime(remainingTotal);
      }

      const destEl = document.getElementById('trip-dest');
      if (destEl) destEl.textContent = destName;

      const destMetaEl = document.getElementById('trip-dest-meta');
      if (destMetaEl) {
        destMetaEl.textContent = buildDestinationMeta(state, route, destName);
      }

      if (offPathEl) {
        if (state.offPathMessage) {
          offPathEl.textContent = state.offPathMessage;
          offPathEl.classList.remove('hidden');
        } else {
          offPathEl.textContent = '';
          offPathEl.classList.add('hidden');
        }
      }

      const floorBanner = document.getElementById('floor-banner');
      const floorBannerText = document.getElementById('floor-banner-text');
      if (floorBanner && floorBannerText) {
        if (spatialReadiness && !spatialReadiness.localizationQualified) {
          floorBanner.classList.add('hidden');
        } else if (state.floorChangeMessage) {
          floorBannerText.textContent = state.floorChangeMessage;
          floorBanner.classList.remove('hidden');
          floorBanner.classList.remove('lv-floor--muted');
        } else if (state.venuePositionActive && state.floorLabel) {
          floorBannerText.textContent = state.floorLabel;
          floorBanner.classList.remove('hidden');
          floorBanner.classList.add('lv-floor--muted');
        } else {
          floorBanner.classList.add('hidden');
          floorBanner.classList.remove('lv-floor--muted');
        }
      }
    },

    setStatus(message, isError) {
      if (arrivalConfirmed) return; // Camera/status chatter cannot dismiss confirmed arrival.
      const statusEl = document.getElementById('status');
      if (!statusEl) return;

      statusEl.textContent = message;
      statusEl.classList.toggle('lv-status--error', !!isError);

      if (window.__fplacesAwaitingCameraStart && !isError) {
        statusEl.classList.add('hidden');
        return;
      }

      statusEl.classList.remove('hidden');

      if (isError) {
        setScanOverlay(false);
        document.getElementById('live-nav')?.classList.add('hidden');
        document.getElementById('arrival-card')?.classList.add('hidden');
        setNavigating(false);
        return;
      }

      const bootMessages = [
        'starting',
        'waiting',
        'route not',
        'move your phone',
        'finding',
        'live view',
        'tap start',
        'tap to',
        'floor tracking',
      ];
      const lower = String(message || '').toLowerCase();
      const isBoot = bootMessages.some((prefix) => lower.includes(prefix));

      if (isBoot) {
        setScanOverlay(true, message || 'Move your phone slowly');
        document.getElementById('live-nav')?.classList.add('hidden');
        document.getElementById('trip-footer')?.classList.add('hidden');
      } else {
        setScanOverlay(false);
      }
    },
  };
})();
