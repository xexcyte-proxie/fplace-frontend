export type PositionSourceType =
  | 'unknown'
  | 'physical-gps-transformed'
  | 'simulator'
  | 'gps'
  | 'apple_indoor'
  | 'indoor_atlas'
  | 'ble_beacon';

/** These references are not interchangeable, even when all contain degrees. */
export interface HeadingObservation {
  degrees: number;
  reference: 'earth' | 'relative-device' | 'camera-world' | 'route-tangent' | 'travel-course';
  northReference: 'true' | 'magnetic' | 'unknown' | 'not-applicable';
  /** Device orientation and camera viewing azimuth require an explicit mapping. */
  referenceAxis?: 'device-orientation' | 'camera-forward' | 'unknown';
  source: string;
  observedAt: number;
  accuracyDegrees: number | null;
  confidence: 'reported' | 'unknown';
  /** Only a surveyed/provider-supplied correction may convert magnetic to true north. */
  trueNorthCorrectionDegrees?: number;
}

export interface FloorEvidence {
  floorId: string | null;
  provenance: 'provider' | 'surveyed-checkpoint' | 'user-confirmed' | 'route-assumed' | 'display-selected' | 'unknown';
  confidence: number | null;
}

/** Integration boundary, not a claim that selecting an indoor provider qualifies it. */
export interface LocalizationQualification {
  method: 'surveyed-checkpoint' | 'qualified-indoor-provider' | 'user-confirmed';
  evidenceId: string;
  mapId: string;
  observedAt: number;
  validUntil: number;
  coverage: 'inside' | 'outside' | 'unknown';
  floor: FloorEvidence;
  /** Bounds must come from the surveyed deployment, never from an AR default. */
  maxPositionErrorMeters: number;
  maxCrossTrackMeters: number;
  maxHeadingErrorDegrees: number;
  minFloorConfidence: number;
}

export interface SpatialRoutePoint {
  latitude: number;
  longitude: number;
  floorId?: string;
  alongPathMeters?: number;
  segmentIndex?: number;
}

export interface LiveMotionDecision {
  classification: 'stationary' | 'moving' | 'uncertain';
  confidence: 'estimated' | 'unknown';
  reason: string;
  observationTimestamp: number | null;
  acceptedAlongMeters: number;
  progressDeltaMeters: number;
  estimatedRouteDisplacementMeters: number;
  physicalMovementVerified: false;
  rawDisplacementMeters: number;
  projectedDeltaMeters: number;
  uncertaintyMeters: number;
  elapsedSeconds: number;
  correctionMeters: number;
}

export interface NavigationArrivalEvidence {
  status: 'unavailable' | 'candidate' | 'qualified' | 'confirmed';
  reason: string;
  routeId: string;
  routeVersion: number;
  positionTimestamp: number | null;
  consecutiveObservations: number;
  distanceToDestinationMeters: number | null;
  basis: 'none' | 'gps-estimate' | 'qualified-location' | 'user-confirmed';
}

export interface NavigationSpatialSnapshot {
  schemaVersion: 1;
  routeId: string;
  routeVersion: number;
  mapId: string;
  raw: FplacesPositionFrame | null;
  accepted: boolean;
  projected: (SpatialRoutePoint & { offRouteMeters: number }) | null;
  committed: SpatialRoutePoint | null;
  display: SpatialRoutePoint | null;
  floor: FloorEvidence;
  qualification: LocalizationQualification | null;
  decision: {
    kind: 'unchanged' | 'position-correction' | 'route-position-update' | 'estimated-movement' | 'user-confirmed-correction';
    committedDeltaMeters: number;
    physicalMovementVerified: false;
  };
}

export interface FplacesPositionFrame {
  latitude: number;
  longitude: number;
  /** Omitted until compass or GPS course is known: 0 is a real north heading. */
  heading?: number;
  accuracy: number;
  /** Browser measurement, separate from compass facing; null means unavailable. */
  speedMps?: number | null;
  courseDegrees?: number | null;
  source: PositionSourceType;
  floorId?: string;
  timestamp?: number;
  /** Meters along the active route polyline (matches 2D map progress). */
  alongPathMeters?: number;
  /** Geometric distance from the raw fix to the snapped route point (live ETA). */
  offRouteMeters?: number;
  segmentIndex?: number;
  headingObservation?: HeadingObservation;
  floorEvidence?: FloorEvidence;
  localizationQualification?: LocalizationQualification;
}

/** Who owns the navigation clock for the AR child. */
export type NavigationAuthority = 'parent-simulator' | 'parent-physical-walk' | 'parent-live' | 'local';

/**
 * Shared navigation progress for 2D ↔ AR handoff and live sync.
 * The parent commits `alongPathMeters` and arrival. AR consumes that clock;
 * legacy maneuver reconstruction remains a separate documented limitation.
 */
export interface NavigationProgressSnapshot {
  movement?: LiveMotionDecision | null;
  arrival?: NavigationArrivalEvidence | null;
  /** Spatial evidence is separate from the parent's accepted navigation clock. */
  spatial?: NavigationSpatialSnapshot;
  /** Current sensor readiness, independent of committed walking distance. */
  positionReliable?: boolean;
  /** Distinguish first-fix acquisition from a degraded position. */
  positionStatus?: 'acquiring' | 'ready' | 'unavailable';
  /** Original accepted observation time and accuracy; heartbeats do not renew them. */
  positionTimestamp?: number;
  positionAccuracy?: number;
  alongPathMeters: number;
  routeTraveledMeters: number;
  routeRemainingMeters: number | null;
  routeSimulating: boolean;
  routeSimulationComplete: boolean;
  latitude?: number;
  longitude?: number;
  heading?: number;
  floorId?: string;
  /** Position provider, or `pwa` when the snapped 2D map is AR’s authority. */
  source?: FplacesPositionFrame['source'] | 'pwa';
  /** When `parent-simulator`, AR must not advance maneuvers autonomously. */
  navigationAuthority?: NavigationAuthority;
  /** Identity of the committed physical-walk stream, independent of AR lifecycle. */
  simulationSessionId?: string;
  simulationSequence?: number;
  /** Monotonic ordering within the current live route. */
  navigationSequence?: number;
  routeId?: string;
  routeVersion?: number;
}
