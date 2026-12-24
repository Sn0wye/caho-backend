import { BadRequestError } from '@/errors';
import { buildLogger } from '@/lib/logger';
import { FakeConsoleOutput } from '@/lib/logger.fakes';
import type { InMemoryGameStore } from '@/repositories/game-store/InMemoryGameStore';
import {
  type GameSeed
} from '@/repositories/game-store/gameStore.fixtures';
import { FakeGameEventPublisher } from '@/services/IGameEventPublisher.fakes';
import { RoundLifecycle } from '@/services/round/RoundLifecycle';
import { FakeRoundTimerStore } from '@/services/round/RoundTimerStore.fakes';
import { graceKey } from '@/services/round/deadlineKeys';
import { describe, expect, it } from 'bun:test';
import { BlackCardDeck } from './BlackCardDeck';
import { RoomOrchestrator } from './RoomOrchestrator';
import {
  ROOM_CODE,
  buildService,
  findPlayer,
  makePlayer,
  makeRoom,
  makeRoomPlayer,
  makeRound
} from './RoomService.fixtures';

// RoomOrchestrator over the real RoomService and RoundLifecycle on one
// InMemoryGameStore. Only Redis (the deadline store) and the publisher are
// faked, so membership, Host and Round fallout come from the rules themselves
// rather than scripted outcomes. Round rules live in RoundLifecycle.spec; here
// we check presence and membership reach them. See issues #24, #25.

const HOST_ID = 'host';
const JUDGE_ID = 'player-judge';

type Harness = {
  orchestrator: RoomOrchestrator;
  store: InMemoryGameStore;
  timers: FakeRoundTimerStore;
  publisher: FakeGameEventPublisher;
  output: FakeConsoleOutput;
};

// Host, Judge and one more Player, mid-game in Round 1.
function gameSeed(overrides: Partial<GameSeed> = {}): GameSeed {
  return {
    room: makeRoom({ hostId: HOST_ID, judgeId: JUDGE_ID }),
    players: [
      makePlayer({ id: HOST_ID, isHost: true }),
      makePlayer({ id: JUDGE_ID }),
      makePlayer({ id: 'player-a' })
    ],
    rounds: [makeRound()],
    ...overrides
  };
}

function lobbySeed(overrides: Partial<GameSeed> = {}): GameSeed {
  return gameSeed({
    room: makeRoom({
      status: 'LOBBY',
      round: 0,
      hostId: HOST_ID,
      judgeId: null
    }),
    rounds: [],
    ...overrides
  });
}

async function build(seed: GameSeed = gameSeed()): Promise<Harness> {
  const { service, store } = await buildService(seed);
  const timers = new FakeRoundTimerStore();
  const publisher = new FakeGameEventPublisher();
  const output = new FakeConsoleOutput();
  const { logger } = buildLogger({ consoleOutput: output });
  const rounds = new RoundLifecycle(
    store,
    service,
    new BlackCardDeck(store),
    timers,
    publisher
  );
  const orchestrator = new RoomOrchestrator(service, rounds, publisher, logger);
  return { orchestrator, store, timers, publisher, output };
}

describe('RoomOrchestrator.joinRoom', () => {
  it('deals a late joiner a full Hand on their private channel', async () => {
    const { orchestrator, store, publisher } = await build();

    await orchestrator.joinRoom({
      roomCode: ROOM_CODE,
      password: null,
      user: makePlayer({ id: 'newcomer' })
    });

    const hand = (await findPlayer(store, 'newcomer'))?.cardIds ?? [];
    expect(hand).toHaveLength(10);
    const dealt = publisher.published.at(-1);
    expect(dealt?.channel).toBe('newcomer');
    if (dealt?.event.event !== 'player.cards-drawn') {
      throw new Error(
        `Expected player.cards-drawn last, got ${dealt?.event.event}`
      );
    }
    expect(dealt.event.payload.map(card => card.id)).toEqual(hand);
  });
});

describe('RoomOrchestrator.startRoom', () => {
  function readyLobby(): GameSeed {
    return lobbySeed({
      room: makeRoom({
        status: 'LOBBY',
        round: 0,
        hostId: HOST_ID,
        judgeId: null,
        password: 'secret'
      }),
      players: [HOST_ID, 'player-a', 'player-b'].map(id =>
        makePlayer({ id: id, isHost: id === HOST_ID, isReady: true })
      )
    });
  }

  it('refuses a start from a non-Host and announces nothing', async () => {
    const { orchestrator, timers, publisher } = await build(readyLobby());

    await expect(orchestrator.startRoom(ROOM_CODE, 'player-a')).rejects.toThrow(
      BadRequestError
    );
    expect(publisher.published).toEqual([]);
    expect(timers.armed.size).toBe(0);
  });
});

describe('RoomOrchestrator.leaveRoom', () => {
  it('hands the Host to an active Player when the Host leaves mid-game', async () => {
    const { orchestrator, store, publisher } = await build();

    await orchestrator.leaveRoom(ROOM_CODE, HOST_ID);

    const room = await store.rooms.getRoomByCode(ROOM_CODE);
    expect(publisher.published).toEqual([
      {
        channel: ROOM_CODE,
        event: { event: 'room.player-left', payload: { id: HOST_ID } }
      },
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.player-update',
          payload: makeRoomPlayer(room?.hostId ?? '', { isHost: true })
        }
      }
    ]);
    expect(room?.hostId).not.toBe(HOST_ID);
  });

  it('ends a LOBBY Room when its Host leaves', async () => {
    const { orchestrator, store, publisher } = await build(lobbySeed());

    await orchestrator.leaveRoom(ROOM_CODE, HOST_ID);

    expect(publisher.published.at(-1)?.event.event).toBe('room.game-end');
    expect((await store.rooms.getRoomByCode(ROOM_CODE))?.status).toBe(
      'FINISHED'
    );
  });

  it('aborts and rotates immediately when the departing Player is the Judge', async () => {
    const { orchestrator, store, timers } = await build();

    await orchestrator.leaveRoom(ROOM_CODE, JUDGE_ID);

    expect((await store.rounds.findById('round-1'))?.status).toBe('ABORTED');
    expect((await store.rounds.find(ROOM_CODE, 2))?.judgeId).not.toBe(JUDGE_ID);
    expect(timers.armed.has(graceKey('round-1'))).toBe(false);
  });

  it('aborts the Round when the Host leaves with no active heir', async () => {
    const seed = gameSeed();
    seed.players = [
      makePlayer({ id: HOST_ID, isHost: true }),
      makePlayer({ id: JUDGE_ID, isActive: false })
    ];
    const { orchestrator, store, publisher } = await build(seed);

    await orchestrator.leaveRoom(ROOM_CODE, HOST_ID);

    expect(publisher.published.at(-1)?.event.event).toBe('room.game-end');
    expect((await store.rounds.findById('round-1'))?.status).toBe('ABORTED');
  });
});

describe('RoomOrchestrator.markPresence', () => {
  it('arms the Judge grace on a drop of the current Judge, holding the Round', async () => {
    const seed = gameSeed();
    seed.players = [
      makePlayer({ id: HOST_ID, isHost: true }),
      makePlayer({ id: JUDGE_ID, score: 3 })
    ];
    const { orchestrator, store, timers } = await build(seed);

    await orchestrator.markPresence(ROOM_CODE, JUDGE_ID, false);

    expect(timers.armed.get(graceKey('round-1'))).toBe(30);
    expect((await store.rounds.findById('round-1'))?.status).toBe('PLAYING');
    expect(await findPlayer(store, JUDGE_ID)).toMatchObject({
      isActive: false,
      score: 3
    });
  });

  it('releases the held Round when the dropped Judge reconnects', async () => {
    const { orchestrator, store, timers } = await build();
    await orchestrator.markPresence(ROOM_CODE, JUDGE_ID, false);

    await orchestrator.markPresence(ROOM_CODE, JUDGE_ID, true);

    expect(timers.cleared).toEqual([graceKey('round-1')]);
    expect(timers.armed.has(graceKey('round-1'))).toBe(false);
    expect((await store.rounds.findById('round-1'))?.judgeDeadline).toBeNull();
  });

  // Regression: a Host refresh in LOBBY closed the socket and ended the Room.
  it('keeps the Room and its Host when the Host drops in LOBBY', async () => {
    const { orchestrator, store, publisher } = await build(lobbySeed());

    await orchestrator.markPresence(ROOM_CODE, HOST_ID, false);

    expect(publisher.published).toEqual([
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.player-update',
          payload: makeRoomPlayer(HOST_ID, { isHost: true, isActive: false })
        }
      }
    ]);
    const room = await store.rooms.getRoomByCode(ROOM_CODE);
    expect(room).toEqual(
      expect.objectContaining({ status: 'LOBBY', hostId: HOST_ID })
    );
  });

  it('still hands Host over when the Host drops IN_PROGRESS', async () => {
    const { orchestrator, store } = await build();

    await orchestrator.markPresence(ROOM_CODE, HOST_ID, false);

    const room = await store.rooms.getRoomByCode(ROOM_CODE);
    expect(room?.hostId).not.toBe(HOST_ID);
    expect((await findPlayer(store, room?.hostId ?? ''))?.isHost).toBe(true);
    expect((await findPlayer(store, HOST_ID))?.isHost).toBe(false);
  });

  it('broadcasts the re-activated Player on reconnect with no departure fallout', async () => {
    const seed = gameSeed();
    seed.players = [
      makePlayer({ id: HOST_ID, isHost: true }),
      makePlayer({ id: JUDGE_ID, isActive: false })
    ];
    const { orchestrator, store, timers, publisher } = await build(seed);

    await orchestrator.markPresence(ROOM_CODE, JUDGE_ID, true);

    expect(publisher.published).toEqual([
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.player-update',
          payload: makeRoomPlayer(JUDGE_ID)
        }
      }
    ]);
    expect((await findPlayer(store, JUDGE_ID))?.isActive).toBe(true);
    expect(timers.armed.size).toBe(0);
  });
});

describe('RoomOrchestrator.playerReady', () => {
  it('rejects the toggle mid-game, where ready means "played this Round"', async () => {
    const { orchestrator, publisher } = await build();

    await expect(orchestrator.playerReady(ROOM_CODE, 'player-a')).rejects.toThrow(
      BadRequestError
    );
    expect(publisher.published).toEqual([]);
  });
});

describe('Room lifecycle logging', () => {
  it('records membership changes without the password or private Hand', async () => {
    const { orchestrator, output } = await build(
      lobbySeed({
        room: makeRoom({
          status: 'LOBBY',
          round: 0,
          hostId: HOST_ID,
          judgeId: null,
          password: 'private-password'
        })
      })
    );

    await orchestrator.joinRoom({
      roomCode: ROOM_CODE,
      password: 'private-password',
      user: makePlayer({ id: 'newcomer', cardIds: ['private-card'] })
    });

    expect(JSON.parse(output.lines[0])).toMatchObject({
      event: 'room.player_joined',
      roomCode: ROOM_CODE,
      playerId: 'newcomer'
    });
    expect(output.lines.join('')).not.toMatch(/private-/);
  });
});
