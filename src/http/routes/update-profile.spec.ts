import { type TestApp, buildTestApp, signedInAs } from '@/app.fakes';
import { makeRoom } from '@/services/room/RoomService.fixtures';
import { afterEach, describe, expect, it } from 'bun:test';

// POST /auth/profile through the app and the user store. issue #26.

let harness: TestApp;
afterEach(async () => {
  await harness.app.close();
});

function updateProfile(userId: string, username: string) {
  return harness.app.inject({
    method: 'POST',
    url: '/auth/profile',
    headers: signedInAs(userId),
    payload: { username, email: null, avatarUrl: null }
  });
}

describe('POST /auth/profile', () => {
  it('persists the new profile through the user store', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo']);

    const reply = await updateProfile('neo', 'the-one');

    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ id: 'neo', name: null, username: 'the-one', email: null, avatarUrl: null });
    expect((await harness.users.findByUsername('the-one'))?.id).toBe('neo');
  });

  it('refuses a username another User holds', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo', 'trinity']);

    const reply = await updateProfile('neo', 'trinity');

    expect(reply.statusCode).toBe(400);
    expect(reply.json().message).toBe('Esse nome de usuário já está em uso.');
  });
});

// Regression: avatarUrl took any URL z.string().url() parses, javascript: and
// data: included, and it is shown to every Player at the table. Neither it nor
// email had a length cap, so an oversized one failed in Postgres as a 500.
describe('POST /auth/profile bounds', () => {
  function updateAvatar(avatarUrl: string | null, email: string | null = null) {
    return harness.app.inject({
      method: 'POST',
      url: '/auth/profile',
      headers: signedInAs('neo'),
      payload: { username: 'neo', email, avatarUrl }
    });
  }

  it.each(['javascript:alert(document.cookie)', 'data:image/svg+xml,<svg/>', 'http://cdn.test/a.png'])(
    'rejects the non-https avatar %s',
    async avatarUrl => {
      harness = await buildTestApp({ room: makeRoom() }, ['neo']);

      expect((await updateAvatar(avatarUrl)).statusCode).toBe(400);
    }
  );

  it('accepts an https avatar', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo']);

    expect((await updateAvatar('https://avatars.githubusercontent.com/u/1')).statusCode).toBe(200);
  });

  it('rejects an avatar or email over 255 characters', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo']);

    expect((await updateAvatar(`https://cdn.test/${'a'.repeat(240)}`)).statusCode).toBe(400);
    expect((await updateAvatar(null, `${'a'.repeat(250)}@test.com`)).statusCode).toBe(400);
  });
});
