import { type TestApp, buildTestApp, signedInAs } from '@/app.fakes';
import { makeRoom } from '@/services/room/RoomService.fixtures';
import { afterEach, describe, expect, it } from 'bun:test';

// POST /auth/profile through the app and the user store. issue #26.

let harness: TestApp;
afterEach(async () => {
  await harness.app.close();
});

function updateProfile(
  userId: string,
  username: string,
  contact = { email: null as string | null, avatarUrl: null as string | null }
) {
  return harness.app.inject({
    method: 'POST',
    url: '/auth/profile',
    headers: signedInAs(userId),
    payload: { username, ...contact }
  });
}

describe('POST /auth/profile', () => {
  it('persists the new profile through the user store', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo']);

    const contact = {
      email: 'neo@matrix.test',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1'
    };

    const reply = await updateProfile('neo', 'the-one', contact);

    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({
      id: 'neo',
      name: null,
      username: 'the-one',
      ...contact
    });
    expect((await harness.users.findByUsername('the-one'))?.id).toBe('neo');
  });

  it('refuses a username another User holds', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo', 'trinity']);

    const reply = await updateProfile('neo', 'trinity');

    expect(reply.statusCode).toBe(400);
    expect(reply.json()).toEqual({
      error: 'Bad Request',
      statusCode: 400,
      message: 'Esse nome de usuário já está em uso.'
    });
  });

  // Regression: neither field had a length cap, so an oversized one failed in
  // Postgres as a 500.
  it('rejects an avatar or email over 255 characters', async () => {
    harness = await buildTestApp({ room: makeRoom() }, ['neo']);

    const longAvatar = {
      email: null,
      avatarUrl: `https://cdn.test/${'a'.repeat(240)}`
    };
    const longEmail = { email: `${'a'.repeat(250)}@test.com`, avatarUrl: null };

    expect((await updateProfile('neo', 'neo', longAvatar)).statusCode).toBe(
      400
    );
    expect((await updateProfile('neo', 'neo', longEmail)).statusCode).toBe(400);
  });
});
