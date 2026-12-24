import { type TestApp, buildTestApp, signedInAs } from '@/app.fakes';
import {
  ROOM_CODE,
  makePlayer,
  makeRoom
} from '@/services/room/RoomService.fixtures';
import { afterEach, describe, expect, it } from 'bun:test';
import { WebSocket } from 'ws';

// Specs run with NODE_ENV=test, so the trusted frontend is http://localhost:3000.
const FRONTEND = 'http://localhost:3000';
const SIBLING_SUBDOMAIN = 'https://blog.caho.com.br';
// What inject() sends as Host, so the origin the API itself is served from.
const API_HOST = 'localhost:8080';
const PLAYER_ID = 'player-a';

let harness: TestApp | null = null;
afterEach(async () => {
  await harness?.app.close();
  harness = null;
});

function app(): TestApp['app'] {
  if (!harness)
    throw new Error(
      'Build the harness first: harness = await buildTestApp(lobby())'
    );
  return harness.app;
}

function postReady(origin?: string) {
  const originHeader: Record<string, string> =
    origin === undefined ? {} : { origin };
  return app().inject({
    method: 'POST',
    url: `/rooms/${ROOM_CODE}/ready`,
    headers: { host: API_HOST, ...signedInAs(PLAYER_ID), ...originHeader }
  });
}

function lobby() {
  return {
    room: makeRoom({ status: 'LOBBY', round: 0, judgeId: null }),
    players: [makePlayer({ id: PLAYER_ID })]
  };
}

// Regression: with the csrf plugin disabled, any same-site page could send
// commands riding the player's SameSite=Lax cookie.
describe('origin guard on commands', () => {
  it('rejects a command from an untrusted origin with 403', async () => {
    harness = await buildTestApp(lobby());

    for (const origin of [
      SIBLING_SUBDOMAIN,
      'http://localhost:4000',
      'null',
      'not a url',
      ''
    ]) {
      expect({ origin, status: (await postReady(origin)).statusCode }).toEqual({
        origin,
        status: 403
      });
    }
  });

  it('lets the frontend and origin-less clients through', async () => {
    harness = await buildTestApp(lobby());

    expect((await postReady(FRONTEND)).statusCode).toBe(204);
    expect((await postReady()).statusCode).toBe(204);
  });
});

async function openSocket(origin: string): Promise<'open' | number> {
  const address = await app().listen({ host: '127.0.0.1', port: 0 });
  const socket = new WebSocket(
    `${address.replace('http', 'ws')}/ws/${PLAYER_ID}`,
    {
      headers: signedInAs(PLAYER_ID),
      origin
    }
  );
  return await new Promise(resolve => {
    socket.once('open', () => {
      socket.close();
      resolve('open');
    });
    // With this listener ws leaves the refused request open; abort it so the
    // app can close.
    socket.once('unexpected-response', (req, res) => {
      req.destroy();
      resolve(res.statusCode ?? 0);
    });
  });
}

// Regression: a same-site page could open the player's socket and read their Hand.
describe('origin guard on WebSocket upgrades', () => {
  it('refuses the handshake from an untrusted origin with 403', async () => {
    harness = await buildTestApp(lobby());

    expect(await openSocket(SIBLING_SUBDOMAIN)).toBe(403);
  });
});
