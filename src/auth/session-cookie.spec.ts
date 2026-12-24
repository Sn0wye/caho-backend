import { afterEach, describe, expect, it, vi } from 'bun:test';
import {
  SESSION_COOKIE_NAME,
  createBlankSessionCookie,
  readSessionCookie
} from './session-cookie';

describe('createBlankSessionCookie', () => {
  it('empties the value and expires the cookie immediately', () => {
    const cookie = createBlankSessionCookie();

    expect(cookie.name).toBe(SESSION_COOKIE_NAME);
    expect(cookie.value).toBe('');
    expect(cookie.attributes.maxAge).toBe(0);
  });
});

describe('readSessionCookie', () => {
  it('extracts the session token from a Cookie header', () => {
    const header = `foo=bar; ${SESSION_COOKIE_NAME}=tok123; baz=qux`;

    expect(readSessionCookie(header)).toBe('tok123');
  });
});

describe('session cookie domain', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('scopes set and blank cookies to COOKIE_DOMAIN when configured', async () => {
    vi.stubEnv('COOKIE_DOMAIN', 'caho.com.br');
    vi.resetModules();
    const cookies = await import('./session-cookie');

    expect(cookies.createSessionCookie('tok').attributes.domain).toBe(
      'caho.com.br'
    );
    expect(cookies.createBlankSessionCookie().attributes.domain).toBe(
      'caho.com.br'
    );
  });
});
