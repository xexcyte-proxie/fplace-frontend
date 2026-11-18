# 2D direction cone — iPhone fix

The missing blue glow has two confirmed code causes:

- `MapMarkerService.isCompassDrivingCone` treated a compass-mode request as a usable heading. Valid provider headings and heading-only ticks were discarded while the map compass was waiting or unavailable. The cone now prefers the map compass only after it is active and settled with a finite heading. North (0°) remains valid; an unknown direction remains unknown.
- `MapApp.goToMyLocation` requested heading access after asynchronous GPS work, and skipped heading access when a route was already running. The location button now primes orientation permission synchronously from the tap, then enables the existing map compass after consent. Rejected permission produces an explanation, and a late response cannot enable a retired marker.

The permission ordering follows the [Device Orientation permission/user-activation requirement](https://www.w3.org/TR/orientation-event/#dom-deviceorientationevent-requestpermission). The fix uses the existing native BlueDot cone and existing location-button hook. It adds no centered overlay, route-progress update or AR localization qualification.

On the updated build, tap **My location**, allow **Motion & Orientation** if prompted, then turn the phone slightly while remaining stationary. The cone depends on an actual heading sample; it does not require walking or advancing the route. If no heading is available, the app does not invent a north-facing cone.

Validation:

- Three heading-handoff regressions failed before the fix. Five new marker checks now cover waiting, failed permission/north, heading-only updates, settled compass priority and unknown heading.
- Four iPhone location-button integration checks failed before the permission change and pass afterward. They cover idle/active navigation, denied permission, immediate request timing and delayed results after marker retirement.
- Targeted positioning/heading/navigation suite: **68 passed**.
- Full suite: **1,220 passed, zero failed, four existing skips**.
- TypeScript, production build and its 48 AR script/reference checks passed. Remote bypass flags were disabled for validation; environment files were unchanged.
- Browser connection failed before page access (`sandboxPolicy` metadata missing). Physical iPhone visual/permission verification remains outstanding. These changes have not been deployed.

Files: `mappedin-pwa/src/map/markers.ts`, `mappedin-pwa/src/services/map-app.ts`, `mappedin-pwa/src/map/markers.test.ts`, `mappedin-pwa/src/services/map-compass-permission.integration.test.ts`.
