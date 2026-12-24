import { UnauthorizedError } from '@/errors';
import type { UserSchema } from '@/schemas';
import { hash } from '@/utils/password';
import { describe, expect, it } from 'bun:test';
import { AuthService } from './AuthService';
import {
  FakeUserRepository,
  UsernameClaimedMidSignUpRepository
} from './AuthService.fakes';
import { SessionService } from './SessionService';
import { FakeSessionRepository } from './SessionService.fakes';

function makeUser(password: string): UserSchema {
  return {
    id: 'user-1',
    name: null,
    email: null,
    username: 'caveman',
    password,
    avatarUrl: null
  };
}

function buildAuthService(user: UserSchema): AuthService {
  const sessions = new FakeSessionRepository({
    ...user,
    providerId: null,
    providerUserId: null
  });
  return new AuthService(
    new FakeUserRepository([user]),
    new SessionService(sessions, () => new Date('2026-06-23T00:00:00Z'))
  );
}

describe('AuthService.signIn', () => {
  it('issues a hardened session cookie for a matching password', async () => {
    const service = buildAuthService(makeUser(await hash('correct horse')));
    const { cookie, user } = await service.signIn('caveman', 'correct horse');
    expect(user.id).toBe('user-1');
    expect(cookie).toMatchObject({
      name: 'auth_session',
      value: expect.stringMatching(/^[a-z2-7]+$/),
      attributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60
      }
    });
  });

  it('rejects a wrong password', async () => {
    const service = buildAuthService(makeUser(await hash('correct horse')));
    await expect(
      service.signIn('caveman', 'battery staple')
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  // Regression: OAuth-only Users have an empty hash, which argon2 throws on.
  it('rejects password sign-in for an OAuth-only User', async () => {
    const service = buildAuthService(makeUser(''));
    await expect(service.signIn('caveman', 'guess')).rejects.toBeInstanceOf(
      UnauthorizedError
    );
  });
});

describe('AuthService.signUp', () => {
  function buildSignUpService(users: FakeUserRepository): AuthService {
    return new AuthService(
      users,
      new SessionService(
        new FakeSessionRepository({
          ...makeUser(''),
          providerId: null,
          providerUserId: null
        }),
        () => new Date('2026-06-23T00:00:00Z')
      )
    );
  }

  it('creates the User with an argon2 hash and issues a session', async () => {
    const users = new FakeUserRepository();
    const { cookie, user } = await buildSignUpService(users).signUp(
      'caveman',
      'correct horse'
    );
    expect(user.username).toBe('caveman');
    expect((await users.findByUsername('caveman'))?.password).toStartWith(
      '$argon2'
    );
    expect(cookie.value).not.toBe('');
  });

  // Regression: sign-up checked the username, then inserted, with no unique
  // constraint behind it, so two racing sign-ups both got the same username.
  it('rejects a username another sign-up claimed after the check', async () => {
    const service = buildSignUpService(
      new UsernameClaimedMidSignUpRepository('caveman')
    );
    await expect(
      service.signUp('caveman', 'correct horse')
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
