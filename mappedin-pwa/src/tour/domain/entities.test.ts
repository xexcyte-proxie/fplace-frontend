import { describe, expect, it } from 'vitest';

import type { HomeExperience } from '../../home/domain/entities';
import {
  contextualProductTourStep,
  initialProductTourSteps,
  isProductTourDontShowAgain,
  nextProductTourIndex,
  preferenceAfterProductTourEnable,
  preferenceAfterProductTourOptOut,
  previousProductTourIndex,
  PRODUCT_TOUR_STEPS,
  productTourStepAt,
  productTourStepsByIds,
  shouldAutoStartProductTour,
  stepsForHomeExperience,
} from './entities';

describe('product tour steps', () => {
  it('keeps unique ids and a target or centered intro', () => {
    const ids = PRODUCT_TOUR_STEPS.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of PRODUCT_TOUR_STEPS) {
      expect(step.title.trim()).not.toBe('');
      expect(step.body.trim()).not.toBe('');
      if (step.placement === 'center') {
        expect(step.targetSelector).toBe('');
      } else {
        expect(step.targetSelector.trim()).not.toBe('');
      }
    }
  });

  it('keeps the tour to the essentials: same steps for every visit', () => {
    for (const experience of ['first-visit', 'returning'] as HomeExperience[]) {
      expect(stepsForHomeExperience(experience).map((s) => s.id)).toEqual([
        'welcome',
        'navigate-tab',
        'social-tab',
        'map-search',
        'try-ar',
      ]);
    }
    // 3 welcome cards + 3 one-time tips, no more.
    expect(PRODUCT_TOUR_STEPS).toHaveLength(6);
  });

  it('welcome tour is 3 cards that point at the tab bar without changing screens', () => {
    const steps = initialProductTourSteps();
    expect(steps.map((step) => step.id)).toEqual(['welcome', 'navigate-tab', 'social-tab']);
    expect(steps.every((step) => step.surface === 'current')).toBe(true);
    expect(steps[1]?.targetSelector).toBe('#nav-map');
    expect(steps[2]?.targetSelector).toBe('#nav-social');
  });

  it('shows one-time tips only for map search, Try AR and the AR map view', () => {
    expect(contextualProductTourStep('map-search')?.id).toBe('map-search');
    expect(contextualProductTourStep('try-ar')?.id).toBe('try-ar');
    expect(contextualProductTourStep('ar-map-view')?.id).toBe('ar-map-view');
    for (const removed of ['welcome', 'navigate-tab', 'my-location', 'social-composer', 'profile-settings']) {
      expect(contextualProductTourStep(removed)).toBeNull();
    }
    expect(productTourStepsByIds(['social-composer'])).toEqual([]);
  });

  it('advances, wraps back, and completes at the end', () => {
    expect(nextProductTourIndex(0, 4)).toBe(1);
    expect(nextProductTourIndex(3, 4)).toBe('complete');
    expect(nextProductTourIndex(0, 0)).toBe('complete');
    expect(previousProductTourIndex(0)).toBe(0);
    expect(previousProductTourIndex(2)).toBe(1);
    expect(productTourStepAt(stepsForHomeExperience('first-visit'), 0)?.id).toBe(
      'welcome',
    );
    expect(productTourStepAt([], 0)).toBeNull();
  });

  it('auto-starts only after onboarding, when the tour is enabled and not dismissed', () => {
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: true,
        tourEnabled: true,
        tourCompleted: false,
        tourActive: false,
        dismissedThisSession: false,
      }),
    ).toBe(true);
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: false,
        tourEnabled: true,
        tourCompleted: false,
        tourActive: false,
        dismissedThisSession: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: true,
        tourEnabled: false,
        tourCompleted: false,
        tourActive: false,
        dismissedThisSession: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: true,
        tourEnabled: true,
        tourCompleted: true,
        tourActive: false,
        dismissedThisSession: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: true,
        tourEnabled: true,
        tourCompleted: false,
        tourActive: true,
        dismissedThisSession: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartProductTour({
        onboardingComplete: true,
        tourEnabled: true,
        tourCompleted: false,
        tourActive: false,
        dismissedThisSession: true,
      }),
    ).toBe(false);
  });

  it('opts out and re-enables as inverse preferences', () => {
    expect(preferenceAfterProductTourOptOut()).toEqual({
      completed: true,
      enabled: false,
      seenContextualStepIds: [],
    });
    expect(preferenceAfterProductTourEnable()).toEqual({
      completed: false,
      enabled: true,
      seenContextualStepIds: [],
    });
    expect(isProductTourDontShowAgain(true)).toBe(false);
    expect(isProductTourDontShowAgain(false)).toBe(true);
  });
});
