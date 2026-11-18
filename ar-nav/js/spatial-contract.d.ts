import type { HeadingObservation, NavigationSpatialSnapshot } from '../../mappedin-pwa/src/position/types';

export interface SpatialReadinessInput {
  now: number;
  route: { routeId?: string; routeVersion?: number; mapId?: string; pathCoordinates?: unknown[] } | null;
  spatial: NavigationSpatialSnapshot | null;
  heading?: HeadingObservation | null;
  cameraReady: boolean;
  engineReady?: boolean;
  sessionError?: boolean;
  trackingReady: boolean;
  navigationSyncReason?: string | null;
  arrived?: boolean;
  worldSessionId?: number;
  registration?: {
    mode: 'absolute-heading' | 'experimental-route-facing'; worldSessionId: number; mapId: string;
    evidenceId?: string; floorId: string; headingReference: 'true' | 'assumed-route-facing';
    routeId?: string; routeVersion?: number;
  } | null;
  parentStatus?: string;
  parentLive?: boolean;
  parentReliable?: boolean;
  experimentalEnabled?: boolean;
  calibrated?: boolean;
}
export interface RenderPresentation {
  mode: 'qualified' | 'experimental' | 'hidden';
  canRender: boolean;
  canAlign: boolean;
  label: string;
  trackingLabel: string;
  group: string;
  message: string;
  requiresAlignment: boolean;
  readiness: SpatialReadiness;
}
export interface SpatialReadiness {
  reason: string | null;
  locationReason: string | null;
  headingReason: string | null;
  registered: boolean;
  message: string;
  localizationQualified: boolean;
  canCalibrate: boolean;
  calibrationReason: string | null;
  calibrationMessage: string;
  canShowWorldGuidance: boolean;
  canGiveNavigationInstruction: boolean;
  arrivalPresentation: 'arrived' | 'route-complete' | null;
}
declare global {
  var FplacesSpatialContract: {
    evaluate(input: SpatialReadinessInput): SpatialReadiness;
    presentation(readiness: SpatialReadiness, input: SpatialReadinessInput): RenderPresentation;
    guidanceState(readiness: SpatialReadiness | null, parentStatus?: string): {reason: string;label:string;group:string;trackingLabel:string;message:string;requiresAlignment:boolean};
    localizationStatus(spatial: NavigationSpatialSnapshot | null, route: SpatialReadinessInput['route'], now: number): string | null;
    headingFromEvent(event: { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number; webkitCompassAccuracy?: number }, now: number, screenDegrees?: number): HeadingObservation | null;
    headingStatus(observation: HeadingObservation | null, now: number, maxError?: number): string | null;
    trueHeading(observation: HeadingObservation | null): number | null;
  };
}
