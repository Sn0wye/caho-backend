import { type TestApp, buildTestApp, signedInAs } from '@/app.fakes';
import {
  ROOM_CODE,
  findPlayer,
  makePlayer,
  makeRoom
} from '@/services/room/RoomService.fixtures';
import { afterEach, describe, expect, it, vi } from 'bun:test';
import { WebSocket } from 'ws';

// The WS route over a real socket: @fastify/websocket 9 has no inject helper.
// The event bus stands in for Redis pub/sub. issue #26.

const PLAYER_ID = 'player-a';

let harness: TestApp;
afterEach(async () => {
  await harness.app.close();
});

// Real sockets on a loaded CI runner can take longer than waitFor's default 1s.
const waitFor = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 4_000 });

let address: string | null = null;
afterEach(() => {
  address = null;
});

type Client = {
  socket: WebSocket;
  received: string[];
  closed: Promise<number>;
};

// Every listener is on before the handshake, so a socket the server closes right
// after opening can't slip past a spec that waits for `closed`.
async function connect(path: string, userId = PLAYER_ID): Promise<Client> {
  address ??= await harness.app.listen({ host: '127.0.0.1', port: 0 });
  const socket = new WebSocket(`${address.replace('http', 'ws')}/ws${path}`, {
    headers: signedInAs(userId)
  });
  const received: string[] = [];
  socket.on('message', message => received.push(message.toString()));
  const closed = new Promise<number>(resolve => socket.once('close', resolve));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  return { socket, received, closed };
}

describe('WS /ws/room/:roomCode', () => {
  // Regression: any signed-in User could subscribe to any Room, password-locked
  // ones included, and read every Black Card and Played Card the REST reads hide.
  it('closes with 1008 and never subscribes a signed-in User outside the Room', async () => {
    const STRANGER_ID = 'player-z';
    harness = await buildTestApp(
      { room: makeRoom(), players: [makePlayer({ id: PLAYER_ID })] },
      [STRANGER_ID]
    );
    const stranger = await connect(`/room/${ROOM_CODE}`, STRANGER_ID);

    expect(await stranger.closed).toBe(1008);
    expect(harness.bus.subscriberCount(ROOM_CODE)).toBe(0);
  });
});

// ADR-0006: the Room socket carries cursor positions in and fans them out.
describe('WS /ws/room/:roomCode cursors', () => {
  const OTHER_ID = 'player-b';
  const cursorEvents = (received: string[]) =>
    received
      .map(message => JSON.parse(message))
      .filter(event => event.event.startsWith('room.cursor'));

  it("relays a seated Player's cursor to the Room and hides it when they disconnect", async () => {
    harness = await buildTestApp({
      room: makeRoom(),
      players: [makePlayer({ id: PLAYER_ID }), makePlayer({ id: OTHER_ID })]
    });
    const sender = await connect(`/room/${ROOM_CODE}`, PLAYER_ID);
    const watcher = await connect(`/room/${ROOM_CODE}`, OTHER_ID);
    await waitFor(() => expect(harness.bus.subscriberCount(ROOM_CODE)).toBe(2));

    await waitFor(() => {
      // Binary frames are not part of the protocol, even with a valid move inside.
      sender.socket.send(
        Buffer.from(
          JSON.stringify({ event: 'cursor.move', payload: { x: 0.1, y: 0.1 } })
        ),
        { binary: true }
      );
      sender.socket.send(
        JSON.stringify({ event: 'cursor.move', payload: { x: 0.5, y: -0.5 } })
      );
      expect(cursorEvents(watcher.received)[0]).toEqual({
        event: 'room.cursor-move',
        payload: { playerId: PLAYER_ID, x: 0.5, y: -0.5 }
      });
    });
    sender.socket.close();

    await waitFor(() =>
      expect(cursorEvents(watcher.received).at(-1)).toEqual({
        event: 'room.cursor-leave',
        payload: { playerId: PLAYER_ID }
      })
    );
    watcher.socket.close();
  });
});

describe('WS /ws/:userId', () => {
  it('marks the Player active on connect and Inactive on disconnect', async () => {
    harness = await buildTestApp({
      room: makeRoom(),
      players: [makePlayer({ id: PLAYER_ID, isActive: false })]
    });
    const { socket } = await connect(`/${PLAYER_ID}`);
    await waitFor(async () =>
      expect((await findPlayer(harness.store, PLAYER_ID))?.isActive).toBe(true)
    );

    socket.close();

    await waitFor(async () =>
      expect((await findPlayer(harness.store, PLAYER_ID))?.isActive).toBe(false)
    );
    expect(harness.bus.published.at(-1)).toMatchObject({
      channel: ROOM_CODE,
      event: {
        event: 'room.player-update',
        payload: { id: PLAYER_ID, isActive: false }
      }
    });
  });
});

describe('WS frame size', () => {
  it('closes the socket with 1009 when a frame exceeds 1024 bytes', async () => {
    harness = await buildTestApp({
      room: makeRoom(),
      players: [makePlayer({ id: PLAYER_ID })]
    });
    const { socket, closed } = await connect(`/room/${ROOM_CODE}`);

    socket.send('x'.repeat(1025));

    expect(await closed).toBe(1009);
  });
});
