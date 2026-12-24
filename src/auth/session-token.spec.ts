import { describe, expect, it } from 'bun:test';
import { generateSessionToken } from './session-token';

describe('generateSessionToken', () => {
  it('produces a fresh token on every call', () => {
    const tokens = new Set(
      Array.from({ length: 100 }, () => generateSessionToken())
    );

    expect(tokens.size).toBe(100);
  });
});
