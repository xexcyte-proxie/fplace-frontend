import { isDesktopArDevice } from './ar/domain/device-access';
import { registerSW } from 'virtual:pwa-register';
import { AppStore } from './state/app-store';
import { MapApp } from './services/map-app';
import { UiRoot } from './ui/ui-root';
import { DebugOverlayHUD } from './ui/DebugOverlayHUD';
import { installArConsoleHelpers, installArDebugRelay, installArMessageBridge, type ArMessageBridgeHost } from './position/bridge';
import { arChannel } from './position/ar-channel';
import { installArPipShell } from './position/ar-pip-shell';
import { appConfig } from './config';
import { createUpdateWhenSafe } from './pwa/update-when-safe';
import { capturePasswordResetLinkFromLocation } from './auth/domain/password-reset-link';
import { applyArPersonOcclusionParam } from './ar/person-occlusion-flag';
import { installSystemDiagnostics, trackAppState } from './diagnostics/app-diagnostics';
import { canMountLogOverlay, mountWalkLogOverlay, shouldShowLogOverlay } from './position/physical-walk/log-overlay';
import {
  clearMockGuestFingerprintRecords,
  listMockGuestFingerprintRecords,
  markCurrentGuestLimitReached,
  validateCurrentGuestAccess,
} from './services/guest-access-service';
import '@fontsource-variable/source-serif-4/wght.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import './styles.css';
import '../../ar-nav/css/arrival-fonts.css';
import '../../ar-nav/css/arrival-dialog.css';
import './styles/social-map-markers.css';
import './styles/profile-screen.css';
import './styles/settings-screen.css';
import './styles/legal-webview-sheet.css';
import './styles/venue-feed.css';
import './styles/notifications-screen.css';
import './styles/post-comments-screen.css';
import './styles/ar-navigation-screen.css';
import './styles/returning-home-screen.css';
import './styles/first-visit-venue-screen.css';
import './styles/navigate-hub-screen.css';
import './styles/product-tour.css';
import './styles/desktop.css';

document.documentElement.dataset.arDevice = isDesktopArDevice() ? 'desktop' : 'mobile';

// Report-only CSP (scripts/security-headers.mjs): log each would-be violation once so a
// test session shows what the policy still needs before it is enforced.
{
  const seenCspReports = new Set<string>();
  document.addEventListener('securitypolicyviolation', (event) => {
    const key = `${event.effectiveDirective} ${event.blockedURI}`;
    if (seenCspReports.has(key)) return;
    seenCspReports.add(key);
    console.warn(`[fplaces] CSP ${event.disposition === 'report' ? 'report-only' : 'blocked'}: ${event.effectiveDirective} ${event.blockedURI || '(inline)'}`);
  });
}

// Capture /reset-password?uid=&token= before boot/routing can drop the query.
capturePasswordResetLinkFromLocation();
{
  // Experimental AR switch (?ar-occlusion=1|debug|0); off unless set on this device.
  let storage: Storage | undefined;
  try { storage = window.localStorage; } catch { storage = undefined; }
  const occlusion = applyArPersonOcclusionParam(window.location.href, storage, window.history);
  if (occlusion) console.info(`[fplaces] AR person occlusion: ${occlusion}`);
}

const mapContainer = document.querySelector('#mappedin-map') as HTMLDivElement;
const uiContainer = document.querySelector('#ui-root') as HTMLDivElement;

installSystemDiagnostics();
installArConsoleHelpers();
installArDebugRelay();

if (import.meta.env.DEV) {
  console.warn(
    '[fplaces] App logs go in the BROWSER DevTools console (Cmd+Option+J in Chrome), not the Cursor terminal.',
  );
  // Simulate guest-limit denial without a real backend:
  //   await __fplacesGuest.markLimitReached(); location.reload();
  (
    window as Window & {
      __fplacesGuest?: {
        markLimitReached: typeof markCurrentGuestLimitReached;
        clear: typeof clearMockGuestFingerprintRecords;
        list: typeof listMockGuestFingerprintRecords;
        validate: typeof validateCurrentGuestAccess;
      };
    }
  ).__fplacesGuest = {
    markLimitReached: markCurrentGuestLimitReached,
    clear: clearMockGuestFingerprintRecords,
    list: listMockGuestFingerprintRecords,
    validate: validateCurrentGuestAccess,
  };
}

const store = new AppStore();
trackAppState((listener) => store.subscribe(listener));

// Check for a new deploy immediately + periodically. A downloaded update waits until it
// cannot interrupt anyone (no route on screen, AR closed, nothing being typed), then the
// page reloads into it. Until then the old version keeps serving its own files.
let applyUpdate: (reloadPage?: boolean) => Promise<void> = async () => {};
const updateWhenSafe = createUpdateWhenSafe({
  getState: () => store.get(),
  subscribe: (listener) => store.subscribe(listener),
  applyUpdate: () => { void applyUpdate(true); },
});
applyUpdate = registerSW({
  immediate: true,
  onNeedRefresh() {
    updateWhenSafe.markPending();
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    const checkForUpdate = () => {
      void registration.update();
    };
    document.addEventListener('visibilitychange', () => {
      // Re-check when the tab becomes visible again (common after a deploy);
      // a hidden page is a good moment to apply a waiting update.
      if (document.visibilityState === 'visible') checkForUpdate();
      else updateWhenSafe.check();
    });
    window.setInterval(checkForUpdate, 60_000);
  },
});
const app = new MapApp(store);
// The app keeps recording its diagnostics log, but the floating LOG button is
// hidden. Add ?log=1 to the URL to show it for a field test.
if (canMountLogOverlay() && shouldShowLogOverlay(window.location.search)) {
  mountWalkLogOverlay(() => app.currentPhysicalWalk);
}
if (import.meta.hot) {
  import.meta.hot.dispose(() => app.disposeLocationPermissionSync());
}
installArMessageBridge(app);
arChannel.install();
installArPipShell({
  maximizeAr: () => app.maximizeAr(),
  closeAr: () => app.closeAr(),
});
const ui = new UiRoot(uiContainer);

/** Stable bound surface for the AR iframe - avoids HMR/`this`/`instanceof` breakage. */
(window as Window & { __fplacesMapApp?: ArMessageBridgeHost }).__fplacesMapApp = {
  isArOpen: () => app.isArOpen(),
  closeAr: () => app.closeAr(),
  minimizeAr: () => app.minimizeAr(),
  maximizeAr: () => app.maximizeAr(),
  endArNavigation: () => app.endArNavigation(),
};

if (appConfig.debug.positionHud) {
  const debugHud = new DebugOverlayHUD();
  debugHud.start();
}

store.subscribe((state) => {
  document.getElementById('splash-static')?.remove();
  ui.render(state, app);
});

void app.start(mapContainer);
