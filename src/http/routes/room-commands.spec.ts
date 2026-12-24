import { type TestApp, buildTestApp, signedInAs } from '@/app.fakes';
import {
  makeBlackCard,
  makeWhiteCard
} from '@/repositories/game-store/gameStore.fixtures';
import {
  ROOM_CODE,
  findPlayer,
  makePlayedCards,
  makePlayer,
  makeRoom,
  makeRoomPlayer,
  makeRound
} from '@/services/room/RoomService.fixtures';
import { playKey } from '@/services/round/deadlineKeys';
import { afterEach, describe, expect, it } from 'bun:test';

// Room commands through the whole app as a signed-in User: the happy path of
// each, down to what is stored and broadcast. Edge cases and races live in the
// RoomOrchestrator / RoundLifecycle specs. issue #26.

const HOST_ID = 'host';
const JUDGE_ID = 'player-judge';

let harness: TestApp;
afterEach(async () => {
  await harness.app.close();
});

function post(path: string, userId: string, payload?: object) {
  return harness.app.inject({
    method: 'POST',
    url: `/rooms${path}`,
    headers: signedInAs(userId),
    payload
  });
}

function lobby(players = [makePlayer({ id: HOST_ID, isHost: true })]) {
  return {
    room: makeRoom({
      status: 'LOBBY' as const,
      round: 0,
      hostId: HOST_ID,
      judgeId: null,
      password: 'secret'
    }),
    players
  };
}

function midGame() {
  return {
    room: makeRoom({
      hostId: HOST_ID,
      judgeId: JUDGE_ID,
      pickedBlackCards: ['black-1']
    }),
    players: [
      makePlayer({ id: HOST_ID, isHost: true, cardIds: ['host-1'] }),
      makePlayer({ id: JUDGE_ID }),
      makePlayer({ id: 'player-a', cardIds: ['a-1'] })
    ],
    rounds: [makeRound()]
  };
}

describe('POST /rooms/create and /rooms/join', () => {
  it('seat the creator and a joiner as the same Player shape, with no password in either reply', async () => {
    harness = await buildTestApp({ room: makeRoom({ code: 'OTHER1' }) }, [
      'creator',
      'joiner'
    ]);
    const settings = { maxPlayers: 4, maxPoints: 5, password: 'secret' };

    const created = await post('/create', 'creator', settings);
    const { code } = created.json();
    const joined = await post('/join', 'joiner', {
      roomCode: code,
      password: 'secret'
    });

    expect(created.statusCode).toBe(201);
    expect(joined.statusCode).toBe(200);
    for (const reply of [created, joined]) {
      expect(reply.json()).toMatchObject({
        code,
        hostId: 'creator',
        status: 'LOBBY'
      });
      expect(reply.json()).toMatchObject({ hasPassword: true });
      expect(reply.body).not.toContain('secret');
    }
    const shape = {
      avatarUrl: null,
      score: 0,
      isReady: false,
      isJudge: false,
      isActive: true,
      cardIds: []
    };
    expect(
      await harness.store.players.getPlayerFromRoom(code, 'creator')
    ).toEqual({ id: 'creator', username: 'creator', isHost: true, ...shape });
    expect(
      await harness.store.players.getPlayerFromRoom(code, 'joiner')
    ).toEqual({ id: 'joiner', username: 'joiner', isHost: false, ...shape });
    expect(harness.bus.published).toEqual([
      {
        channel: code,
        event: {
          event: 'room.player-joined',
          payload: makeRoomPlayer('joiner')
        }
      }
    ]);
  });

  // Regression: a password only locked a Room when isPublic was false, so a
  // public Room with a password let anyone in. The password alone decides now.
  it('rejects joining a locked Room without a password', async () => {
    harness = await buildTestApp(lobby(), ['joiner']);

    const reply = await post('/join', 'joiner', {
      roomCode: ROOM_CODE,
      password: null
    });

    expect(reply.statusCode).toBe(400);
  });

  it('rejects a wrong password and announces nothing', async () => {
    harness = await buildTestApp(lobby(), ['joiner']);

    const reply = await post('/join', 'joiner', {
      roomCode: ROOM_CODE,
      password: 'wrong'
    });

    expect(reply.statusCode).toBe(400);
    expect(harness.bus.published).toEqual([]);
  });
});

describe('POST /rooms/start', () => {
  it('starts the game: a room.started with no password, each Hand only to its owner, then Round 1', async () => {
    const ready = [HOST_ID, 'player-a', 'player-b'].map(id =>
      makePlayer({ id, isHost: id === HOST_ID, isReady: true })
    );
    harness = await buildTestApp(lobby(ready));

    const reply = await post('/start', HOST_ID, { roomCode: ROOM_CODE });

    expect(reply.statusCode).toBe(204);
    const [started, ...rest] = harness.bus.published;
    const announced = rest.pop();
    expect(started).toMatchObject({
      channel: ROOM_CODE,
      event: {
        event: 'room.started',
        payload: { room: { code: ROOM_CODE, status: 'IN_PROGRESS', round: 1 } }
      }
    });
    expect(JSON.stringify(started)).not.toContain('secret');
    expect(JSON.stringify(started)).not.toContain('"password"');
    const players = await harness.store.players.getRoomPlayersByCode(ROOM_CODE);
    expect(
      players.map(({ isReady, cardIds }) => ({
        isReady,
        cards: cardIds.length
      }))
    ).toEqual(players.map(() => ({ isReady: false, cards: 10 })));
    expect<unknown>(rest).toEqual(
      players.map(({ id, cardIds }) => ({
        channel: id,
        event: {
          event: 'player.cards-drawn',
          payload: cardIds.map(makeWhiteCard)
        }
      }))
    );
    const round = await harness.store.rounds.find(ROOM_CODE, 1);
    const room = await harness.store.rooms.getRoomByCode(ROOM_CODE);
    expect(round).toMatchObject({
      status: 'PLAYING',
      judgeId: room?.judgeId,
      playDeadline: expect.any(Date)
    });
    expect(harness.timers.armed.get(playKey(round?.id ?? ''))).toBe(60);
    expect<unknown>(announced).toEqual({
      channel: ROOM_CODE,
      event: {
        event: 'room.round-start',
        payload: {
          roundNumber: 1,
          judgeId: room?.judgeId,
          blackCard: makeBlackCard({ id: 'black-1' })
        }
      }
    });
  });
});

describe('POST /rooms/:roomCode/ready', () => {
  it('toggles the caller ready flag in the lobby and announces it', async () => {
    harness = await buildTestApp(lobby());

    expect((await post(`/${ROOM_CODE}/ready`, HOST_ID)).statusCode).toBe(204);
    expect((await findPlayer(harness.store, HOST_ID))?.isReady).toBe(true);
    expect(harness.bus.published).toEqual([
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.player-update',
          payload: makeRoomPlayer(HOST_ID, { isHost: true, isReady: true })
        }
      }
    ]);
  });
});

describe('POST /rooms/leave', () => {
  it('removes the caller from the Room and announces only the leave', async () => {
    harness = await buildTestApp(midGame());

    expect(
      (await post('/leave', 'player-a', { roomCode: ROOM_CODE })).statusCode
    ).toBe(204);
    expect(await findPlayer(harness.store, 'player-a')).toBeUndefined();
    expect(harness.bus.published).toEqual([
      {
        channel: ROOM_CODE,
        event: { event: 'room.player-left', payload: { id: 'player-a' } }
      }
    ]);
  });
});

describe('POST /rooms/end', () => {
  it('ends the game for the Host: aborts the Round, then broadcasts and returns the Ranking', async () => {
    const game = midGame();
    // Dropping out does not take a Player off the Ranking.
    game.players[2].score = 3;
    game.players[2].isActive = false;
    game.players[1].score = 1;
    harness = await buildTestApp(game);

    const reply = await post('/end', HOST_ID, { roomCode: ROOM_CODE });

    expect(reply.statusCode).toBe(200);
    const ranking = [
      { id: 'player-a', username: 'player-a', avatarUrl: null, score: 3 },
      { id: JUDGE_ID, username: JUDGE_ID, avatarUrl: null, score: 1 },
      { id: HOST_ID, username: HOST_ID, avatarUrl: null, score: 0 }
    ];
    expect(reply.json()).toEqual(ranking);
    expect(harness.bus.published).toEqual([
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.round-end',
          payload: {
            roundNumber: 1,
            winner: null,
            winnerId: null,
            newScore: null,
            reason: 'aborted'
          }
        }
      },
      {
        channel: ROOM_CODE,
        event: { event: 'room.game-end', payload: ranking }
      }
    ]);
    expect((await harness.store.rooms.getRoomByCode(ROOM_CODE))?.status).toBe(
      'FINISHED'
    );
    expect((await harness.store.rounds.findById('round-1'))?.status).toBe(
      'ABORTED'
    );
  });

  it('refuses anyone but the Host', async () => {
    harness = await buildTestApp(midGame());

    expect(
      (await post('/end', 'player-a', { roomCode: ROOM_CODE })).statusCode
    ).toBe(400);
    expect((await harness.store.rooms.getRoomByCode(ROOM_CODE))?.status).toBe(
      'IN_PROGRESS'
    );
  });
});

describe('POST /rooms/:roomCode/play-cards', () => {
  // `player.cards-drawn` replaces the client's Hand, so it must carry the whole
  // refilled Hand, not just the cards drawn to top it up.
  it('accepts a play, announces it, sends back the whole refilled Hand and waits for the others', async () => {
    const game = midGame();
    game.players[2].cardIds = ['a-1', 'a-2'];
    harness = await buildTestApp(game);

    const reply = await post(`/${ROOM_CODE}/play-cards`, 'player-a', ['a-1']);

    expect(reply.statusCode).toBe(204);
    expect(await findPlayer(harness.store, 'player-a')).toMatchObject({
      isReady: true,
      cardIds: ['a-2', 'pool-1']
    });
    expect(harness.bus.published).toEqual([
      {
        channel: ROOM_CODE,
        event: {
          event: 'room.player-update',
          payload: makeRoomPlayer('player-a', { isReady: true })
        }
      },
      {
        channel: 'player-a',
        event: {
          event: 'player.cards-drawn',
          payload: ['a-2', 'pool-1'].map(makeWhiteCard)
        }
      }
    ]);
    expect((await harness.store.rounds.findById('round-1'))?.status).toBe(
      'PLAYING'
    );
  });
});

describe('POST /rooms/:roomCode/winner', () => {
  it('lets the Judge pick a Played Card: one self-contained round end, then the next Round', async () => {
    harness = await buildTestApp({
      ...midGame(),
      rounds: [makeRound({ status: 'JUDGING' })],
      playedCards: [makePlayedCards('player-a')]
    });

    const [winner] =
      await harness.store.playedCards.findByRoomCodeAndRoundNumber(
        ROOM_CODE,
        1
      );

    const reply = await post(`/${ROOM_CODE}/winner`, JUDGE_ID, {
      winnerPlayerId: 'player-a'
    });

    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ success: true });
    expect((await findPlayer(harness.store, 'player-a'))?.score).toBe(1);
    const next = await harness.store.rounds.find(ROOM_CODE, 2);
    expect<unknown>(harness.bus.published.map(({ event }) => event)).toEqual([
      {
        event: 'room.round-end',
        payload: {
          roundNumber: 1,
          winner,
          winnerId: 'player-a',
          newScore: 1,
          reason: 'picked'
        }
      },
      {
        event: 'room.round-start',
        payload: {
          roundNumber: 2,
          judgeId: next?.judgeId,
          blackCard: makeBlackCard({ id: 'black-2' })
        }
      }
    ]);
    expect(harness.timers.armed.get(playKey(next?.id ?? ''))).toBe(60);
    expect(await harness.store.rooms.getRoomByCode(ROOM_CODE)).toMatchObject({
      round: 2,
      prevJudgeId: JUDGE_ID,
      judgeId: next?.judgeId,
      currentBlackCardId: 'black-2',
      pickedBlackCards: ['black-1', 'black-2']
    });
    expect((await harness.store.rounds.findById('round-1'))?.status).toBe(
      'COMPLETE'
    );
  });
});
