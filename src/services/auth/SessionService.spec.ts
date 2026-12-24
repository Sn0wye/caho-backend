import { hashToken } from '@/auth/session-token';
import type { SessionUser } from '@/auth/session-types';
import { beforeEach, describe, expect, it } from 'bun:test';
import { FakeSessionRepository } from './SessionService.fakes';
import { SessionService } from './SessionService';

const DAY = 24 * 60 * 60 * 1000;
const SESSION_LENGTH = 30 * DAY;
const NOW = new Date('2026-06-23T00:00:00Z');

function makeUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-1',
    name: null,
    username: 'caveman',
    email: null,
    avatarUrl: null,
    providerId: null,
    providerUserId: null,
    ...overrides
  };
}

describe('SessionService', () => {
  let repo: FakeSessionRepository;
  let service: SessionService;

  beforeEach(() => {
    repo = new FakeSessionRepository(makeUser());
    service = new SessionService(repo, () => NOW);
  });

  it('persists a new session under the hashed token', async () => {
    const session = await service.createSession('rawtoken', 'user-1');

    expect(session.userId).toBe('user-1');
    expect(session.fresh).toBe(false);
    expect(session.expiresAt.getTime()).toBe(NOW.getTime() + SESSION_LENGTH);
    const [storedId] = repo.sessions.keys();
    expect(storedId).toBe(hashToken('rawtoken'));
    expect(storedId).toMatch(/^[0-9a-f]{64}$/);
  });

  it('validates only the live token and returns the bound user', async () => {
    let now = NOW;
    service = new SessionService(repo, () => now);
    const { expiresAt } = await service.createSession('rawtoken', 'user-1');
    // One millisecond short of the halfway mark, where renewal starts.
    now = new Date(NOW.getTime() + SESSION_LENGTH / 2 - 1);

    const { session, user } = await service.validateSessionToken('rawtoken');

    expect(user?.username).toBe('caveman');
    expect(session?.fresh).toBe(false);
    expect(session?.expiresAt).toEqual(expiresAt);
    expect(await service.validateSessionToken('wrongone')).toEqual({
      session: null,
      user: null
    });
  });

  it('deletes and rejects a session at the instant it expires', async () => {
    repo.sessions.set(hashToken('rawtoken'), {
      id: hashToken('rawtoken'),
      userId: 'user-1',
      expiresAt: NOW
    });

    const result = await service.validateSessionToken('rawtoken');

    expect(result).toEqual({ session: null, user: null });
    expect(repo.sessions.size).toBe(0);
  });

  it('renews a session from the halfway mark and persists the new expiry', async () => {
    const id = hashToken('rawtoken');
    repo.sessions.set(id, {
      id,
      userId: 'user-1',
      expiresAt: new Date(NOW.getTime() + SESSION_LENGTH / 2)
    });

    const { session } = await service.validateSessionToken('rawtoken');

    expect(session?.fresh).toBe(true);
    expect(repo.sessions.get(id)?.expiresAt.getTime()).toBe(
      session?.expiresAt.getTime()
    );
    expect(session?.expiresAt.getTime()).toBe(NOW.getTime() + SESSION_LENGTH);
  });
});
