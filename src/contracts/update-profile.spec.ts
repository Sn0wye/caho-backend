import { describe, expect, it } from 'bun:test';
import { isHttpsUrl } from './update-profile';

describe('isHttpsUrl', () => {
  it('accepts an https URL', () => {
    expect(isHttpsUrl('https://avatars.githubusercontent.com/u/1')).toBe(true);
  });

  it('rejects other schemes and unparsable values', () => {
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsUrl('http://cdn.test/a.png')).toBe(false);
    expect(isHttpsUrl('not a url')).toBe(false);
  });
});
