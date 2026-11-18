import { positionTelemetry } from './position/debug/telemetryLogger';
import { isDesktopArDevice } from './ar/domain/device-access';
import { registerSW } from 'virtual:pwa-register';
import { AppStore } from './state/app-store';
import { MapApp } from './services/map-app';
import { UiRoot } from './ui/ui-root';
import { DebugOverlayHUD } from './ui/DebugOverlayHUD';
import { installArConsoleHelpers, installArDebugRelay, installArMessageBridge, type ArMessageBridgeHost } from './position/bridge';
import { installArPipShell } from './position/ar-pip-shell';
import { appConfig } from './config';
import { capturePasswordResetLinkFromLocation } from './auth/domain/password-reset-link';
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

// Capture /reset-password?uid=&token= before boot/routing can drop the query.
capturePasswordResetLinkFromLocation();

// Check for a new deploy immediately + periodically; autoUpdate reloads when SW changes.
registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    const checkForUpdate = () => {
      void registration.update();
    };
    // Re-check when the tab becomes visible again (common after a deploy).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
    window.setInterval(checkForUpdate, 60_000);
  },
});

const mapContainer = document.querySelector('#mappedin-map') as HTMLDivElement;
const uiContainer = document.querySelector('#ui-root') as HTMLDivElement;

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
const app = new MapApp(store);
if (import.meta.hot) {
  import.meta.hot.dispose(() => app.disposeLocationPermissionSync());
}
installArMessageBridge(app);
installArPipShell({
  maximizeAr: () => app.maximizeAr(),
  closeAr: () => app.closeAr(),
});
const ui = new UiRoot(uiContainer);

/** Stable bound surface for the AR iframe - avoids HMR/`this`/`instanceof` breakage. */
(window as Window & { __fplacesMapApp?: ArMessageBridgeHost }).__fplacesMapApp = {
  isArOpen: () => app.isArOpen(),
  startRouteMovement: () => app.startRouteMovement(),
  closeAr: () => app.closeAr(),
  minimizeAr: () => app.minimizeAr(),
  maximizeAr: () => app.maximizeAr(),
  lockNavigationArrival: () => app.lockNavigationArrival(),
  endArNavigation: () => app.endArNavigation(),
};

// Explicit local-only capture/replay of the existing positioning recorder.
(window as Window & { __fplacesNavigationDiagnostics?: unknown }).__fplacesNavigationDiagnostics = {
  record: (enabled = true) => positionTelemetry.setNavigationRecording(enabled),
  export: () => positionTelemetry.exportNavigation(),
  replay: (capture: string) => positionTelemetry.replayNavigation(capture),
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
