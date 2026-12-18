import type { HomeExperience } from '../../home/domain/entities';

/**
 * Screen the tour must show before highlighting a control. 'current' keeps the
 * user on the screen they are on (used for the tab bar, visible everywhere).
 */
export type ProductTourSurface =
  | 'current'
  | 'home'
  | 'navigate'
  | 'map'
  | 'social'
  | 'profile'
  | 'ar';

export type ProductTourPlacement = 'top' | 'bottom' | 'left' | 'center';

export type ProductTourAudience = HomeExperience | 'any';

export interface ProductTourStep {
  id: string;
  title: string;
  body: string;
  /** Empty selector = centered intro card with no spotlight hole. */
  targetSelector: string;
  placement: ProductTourPlacement;
  surface: ProductTourSurface;
  audience: ProductTourAudience;
}

/**
 * Essentials only:
 * - Welcome tour (once, after entering the first venue): 3 cards.
 * - One-time tips, each shown the first time that feature is reached:
 *   map search, Try AR, and the AR + map view.
 */
export const PRODUCT_TOUR_STEPS: readonly ProductTourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to fplaces',
    body: 'A quick look at the two tabs that matter most. Skip anytime.',
    targetSelector: '',
    placement: 'center',
    surface: 'current',
    audience: 'any',
  },
  {
    id: 'navigate-tab',
    title: 'Navigate',
    body: 'Find any place in the venue and get a walking route, in 2D or AR.',
    targetSelector: '#nav-map',
    placement: 'top',
    surface: 'current',
    audience: 'any',
  },
  {
    id: 'social-tab',
    title: 'Social',
    body: 'See what fans at your venue are sharing, and post your own updates.',
    targetSelector: '#nav-social',
    placement: 'top',
    surface: 'current',
    audience: 'any',
  },
  {
    id: 'map-search',
    title: 'Search the map',
    body: 'Search places or tap the map to choose your start and destination.',
    targetSelector: '[data-tour-id="map-search"]',
    placement: 'bottom',
    surface: 'map',
    audience: 'any',
  },
  {
    id: 'try-ar',
    title: 'Try AR navigation',
    body: 'Choose a route, then open AR for camera guidance.',
    targetSelector: '#navigate-ar-btn',
    placement: 'bottom',
    surface: 'navigate',
    audience: 'any',
  },
  {
    id: 'ar-map-view',
    title: 'Show AR with the map',
    body: 'Tap Map to minimize AR. Tap the small AR view to expand it.',
    targetSelector: '',
    placement: 'center',
    surface: 'ar',
    audience: 'any',
  },
];

export function stepsForHomeExperience(
  experience: HomeExperience,
): ProductTourStep[] {
  return PRODUCT_TOUR_STEPS.filter(
    (step) => step.surface !== 'ar' && (step.audience === 'any' || step.audience === experience),
  );
}

const INITIAL_PRODUCT_TOUR_STEP_IDS = ['welcome', 'navigate-tab', 'social-tab'] as const;

const CONTEXTUAL_PRODUCT_TOUR_STEP_IDS = ['map-search', 'try-ar', 'ar-map-view'] as const;

export function productTourStepsByIds(ids: readonly string[]): ProductTourStep[] {
  return ids
    .map((id) => PRODUCT_TOUR_STEPS.find((step) => step.id === id) ?? null)
    .filter((step): step is ProductTourStep => step != null);
}

export function initialProductTourSteps(): ProductTourStep[] {
  return productTourStepsByIds(INITIAL_PRODUCT_TOUR_STEP_IDS);
}

export function contextualProductTourStep(id: string): ProductTourStep | null {
  if (
    !CONTEXTUAL_PRODUCT_TOUR_STEP_IDS.some(
      (contextualId) => contextualId === id,
    )
  ) {
    return null;
  }
  return PRODUCT_TOUR_STEPS.find((step) => step.id === id) ?? null;
}

export function productTourStepAt(
  steps: readonly ProductTourStep[],
  index: number,
): ProductTourStep | null {
  if (index < 0 || index >= steps.length) return null;
  return steps[index] ?? null;
}

export function nextProductTourIndex(
  index: number,
  total: number,
): number | 'complete' {
  if (total <= 0) return 'complete';
  if (index + 1 >= total) return 'complete';
  return index + 1;
}

export function previousProductTourIndex(index: number): number {
  return Math.max(0, index - 1);
}

export interface ProductTourPreference {
  /** True after the user finished the tour or opted out on this device. */
  completed: boolean;
  /** Settings / “don’t show again” switch. Auto-start requires this to be on. */
  enabled: boolean;
  /** Contextual tip ids already shown on this device. */
  seenContextualStepIds: string[];
}

export const DEFAULT_PRODUCT_TOUR_PREFERENCE: ProductTourPreference = {
  completed: false,
  enabled: true,
  seenContextualStepIds: [],
};

export function shouldAutoStartProductTour(options: {
  onboardingComplete: boolean;
  tourEnabled: boolean;
  tourCompleted: boolean;
  tourActive: boolean;
  dismissedThisSession: boolean;
}): boolean {
  return (
    options.onboardingComplete &&
    options.tourEnabled &&
    !options.tourCompleted &&
    !options.tourActive &&
    !options.dismissedThisSession
  );
}

/** Persist after Finish, Skip with “don’t show again”, or Settings off. */
export function preferenceAfterProductTourOptOut(): ProductTourPreference {
  return { ...DEFAULT_PRODUCT_TOUR_PREFERENCE, completed: true, enabled: false };
}

/** Persist after Settings turns the tour back on. */
export function preferenceAfterProductTourEnable(): ProductTourPreference {
  return { ...DEFAULT_PRODUCT_TOUR_PREFERENCE, completed: false, enabled: true };
}

/** Checkbox on the dialog is the inverse of the enabled preference. */
export function isProductTourDontShowAgain(enabled: boolean): boolean {
  return !enabled;
}
