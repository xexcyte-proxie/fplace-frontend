import { afterEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
  listCategories: vi.fn(async () => ({ results: [{ id: 1, is_active: true, order: 1 }], next: null })),
  listFloors: vi.fn(async () => ({ results: [{ id: 7 }], next: null })),
  listSections: vi.fn(async () => ({ results: [{ id: 9 }], next: null })),
  listVenues: vi.fn(async () => ({ results: [{ id: 3 }], next: null })),
}));
const auth = vi.hoisted(() => ({ getProfile: vi.fn(async () => ({ id: 1 })), updateProfile: vi.fn(async () => ({ id: 1 })), login: vi.fn(async () => ({})) }));
vi.mock('../forum/data/forum-repository-impl', () => ({ forumRepository: repo }));
vi.mock('../auth/data/auth-repository-impl', () => ({ authRepository: auth }));
vi.mock('../auth/data/datasources/token-local-datasource', () => ({
  tokenLocalDatasource: { getAccessToken: () => 'token-a', load: () => ({ access: 'token-a' }), getRefreshToken: () => null, clear: vi.fn(), isGuestToken: () => false },
}));

import { listAllCategories, listAllFloors, listAllSections, listAllVenues, loadVenueCatalog } from './forum-service';
import { fetchCurrentUser, loginUser, updateCurrentUser } from './auth-service';
import { clearCachedRequests } from './request-cache';

afterEach(() => { clearCachedRequests(); vi.clearAllMocks(); });

describe('startup asks the server once per list (15 Dec log: categories x4, floors x3, sections x3)', () => {
  it('reuses venues, categories, floors and sections across screens', async () => {
    for (let i = 0; i < 4; i++) {
      await loadVenueCatalog(3);
      await listAllSections(3, 7);
      await listAllVenues();
    }
    expect(repo.listCategories).toHaveBeenCalledOnce();
    expect(repo.listFloors).toHaveBeenCalledOnce();
    expect(repo.listSections).toHaveBeenCalledOnce();
    expect(repo.listVenues).toHaveBeenCalledOnce();
  });
  it('keeps venues and floors separate per venue, and sections per floor', async () => {
    await listAllFloors(3); await listAllFloors(4);
    await listAllSections(3, 7); await listAllSections(3, 8);
    expect(repo.listFloors).toHaveBeenCalledTimes(2);
    expect(repo.listSections).toHaveBeenCalledTimes(2);
  });
  it('callers cannot change the shared category list', async () => {
    (await listAllCategories()).length = 0;
    expect(await listAllCategories()).toHaveLength(1);
  });
  it('shares one profile fetch, and refetches after a profile change or sign-in', async () => {
    await Promise.all([fetchCurrentUser(), fetchCurrentUser()]); await fetchCurrentUser();
    expect(auth.getProfile).toHaveBeenCalledOnce();
    await updateCurrentUser({} as never); await fetchCurrentUser();
    expect(auth.getProfile).toHaveBeenCalledTimes(2);
    await loginUser({} as never); await fetchCurrentUser();
    expect(auth.getProfile).toHaveBeenCalledTimes(3);
  });
});
