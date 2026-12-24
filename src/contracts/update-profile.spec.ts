import { describe, expect, it } from 'bun:test';
import { isHttpsUrl, updateProfileRequest } from './update-profile';

// Regression: avatarUrl took any URL z.string().url() parses, javascript: and
// data: included, and it is shown to every Player at the table.
describe('updateProfileRequest', () => {
  it('rejects an avatar that is not an https URL', () => {
    for (const avatarUrl of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      'http://cdn.test/a.png',
      'not a url'
    ]) {
      const parsed = updateProfileRequest.safeParse({
        username: 'neo',
        email: null,
        avatarUrl
      });

      expect({ avatarUrl, accepted: parsed.success }).toEqual({
        avatarUrl,
        accepted: false
      });
      expect({ avatarUrl, https: isHttpsUrl(avatarUrl) }).toEqual({
        avatarUrl,
        https: false
      });
    }
  });
});
