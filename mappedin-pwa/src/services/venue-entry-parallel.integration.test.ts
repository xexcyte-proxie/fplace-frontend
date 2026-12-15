import { describe, expect, it, vi } from 'vitest';
import { initialAppState } from '../types';

vi.mock('@mappedin/mappedin-js', () => ({}));
vi.mock('@mappedin/blue-dot', () => ({}));
const feed = vi.hoisted(() => ({ resolve: null as null | ((v: unknown) => void) }));
vi.mock('./forum-service', async importOriginal => ({
  ...await importOriginal<typeof import('./forum-service')>(),
  loadInitialVenueFeed: vi.fn(() => new Promise(r => { feed.resolve = r; })),
  loadVenueCatalog: vi.fn(async () => ({ floors: [], sections: [], categories: [] })),
}));
const maps = vi.hoisted(() => ({ prefetchMapsToken: vi.fn() }));
vi.mock('./maps-service', async importOriginal => ({ ...await importOriginal<typeof import('./maps-service')>(), ...maps }));

import { MapApp } from './map-app';

describe('entering a venue starts independent work together', () => {
  it('fetches the map token and downloads the map while the feed and profile are still loading', async () => {
    const state = initialAppState();
    Object.assign(state, {
      selectedVenueId: '3', selectedGateId: '9',
      forumVenues: [{ id: 3, name: 'Stadium', mappedinMapId: 'map-1' }],
      forumSections: [{ id: 9 }], forumCategories: [{ id: 1 }],
      authUser: { id: 5 },
    });
    const app = Object.create(MapApp.prototype) as any;
    let profileDone!: (v: unknown) => void;
    Object.assign(app, {
      store: { get: () => state, patch: (p: object) => Object.assign(state, p) },
      authSessionGeneration: 1, venueEnterInFlight: false, allConversationNextPages: new Map(),
      venueFeedScopeGeneration: 0, seenForumCommentIds: new Set(),
      refreshProfileQuietly: vi.fn(() => new Promise(r => { profileDone = r; })),
      ensureMapForSelectedVenue: vi.fn(async () => {}),
      showToast: vi.fn(), flagViewerKey: () => 'v',
      hydrateVenueFeedCommentCounts: vi.fn(), connectVenueLiveFeed: vi.fn(), disconnectLocationLiveFeed: vi.fn(),
      bootstrapPersonalNotifications: vi.fn(), completeOnboarding: vi.fn(), beginLocationPermissionGate: vi.fn(),
      handleAuthFailure: vi.fn(),
    });
    const entering = app.enterSelectedVenue({ skipLocationGate: true });
    await Promise.resolve(); await Promise.resolve();
    // Nothing has come back from the server yet, but all four requests are under way.
    expect(app.refreshProfileQuietly).toHaveBeenCalledOnce();
    expect(maps.prefetchMapsToken).toHaveBeenCalledOnce();
    expect(app.ensureMapForSelectedVenue).toHaveBeenCalledOnce();
    expect(feed.resolve).not.toBeNull();
    feed.resolve!({ results: [], next: null, count: 0 }); profileDone({ id: 5 });
    await entering;
    expect(app.handleAuthFailure).not.toHaveBeenCalled();
    expect(state.authUser).toEqual({ id: 5 });
    expect(app.completeOnboarding).toHaveBeenCalledOnce();
  });
});
