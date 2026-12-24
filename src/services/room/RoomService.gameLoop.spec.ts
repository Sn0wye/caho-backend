import { BadRequestError } from '@/errors';
import { describe, expect, it } from 'bun:test';
import {
  ROOM_CODE,
  buildService,
  makePlayer,
  makeRoom,
  makeRound
} from './RoomService.fixtures';

// Regression specs for the gaps that broke the loop past Round 1: plays outside
// their phase and lobby-only rules. Rotation and Judge picks moved to
// RoundLifecycle.spec (#25).

const judge = () => makePlayer({ id: 'player-judge', isJudge: true });

describe('RoomService.playCards rules', () => {
  const hand = ['w1', 'w2', 'w3'];

  function buildPlay(pick: number) {
    return buildService({
      room: makeRoom(),
      players: [judge(), makePlayer({ id: 'player-a', cardIds: hand })],
      rounds: [makeRound()],
      blackCards: [{ id: 'black-1', text: 'prompt', pick, packId: 'p' }]
    });
  }

  it("rejects a count that does not match the Black Card's pick", async () => {
    const { service } = await buildPlay(2);

    await expect(
      service.playCards(ROOM_CODE, 'player-a', ['w1'])
    ).rejects.toThrow('pede 2');
  });

  it('rejects a play once the Room is no longer in progress', async () => {
    const { service } = await buildService({
      room: makeRoom({ status: 'FINISHED' }),
      players: [makePlayer({ id: 'player-a', cardIds: hand })],
      rounds: [makeRound()]
    });

    await expect(
      service.playCards(ROOM_CODE, 'player-a', ['w1'])
    ).rejects.toThrow(BadRequestError);
  });

  it('records the play in order, refills the whole Hand and marks the Player as played', async () => {
    const { service, store } = await buildPlay(2);

    const { player, hand: refilled } = await service.playCards(
      ROOM_CODE,
      'player-a',
      ['w3', 'w1']
    );

    const [playedCards] = await store.playedCards.findByRoomCodeAndRoundNumber(
      ROOM_CODE,
      1
    );
    expect(playedCards.whiteCards.map(card => card.id)).toEqual(['w3', 'w1']);
    expect(refilled.map(card => card.id)).toEqual(['w2', 'pool-1', 'pool-2']);
    expect(player.isReady).toBe(true);
  });
});

describe('RoomService.startGame', () => {
  function buildLobby(guestReady = true) {
    return buildService({
      room: makeRoom({
        status: 'LOBBY',
        round: 0,
        hostId: 'host',
        judgeId: null
      }),
      players: [
        makePlayer({ id: 'host', isHost: true, isReady: true }),
        makePlayer({ id: 'guest-a', isReady: guestReady }),
        makePlayer({ id: 'guest-b', isReady: true })
      ],
      rounds: []
    });
  }

  // Both starts read LOBBY before either wrote; only the conditional claim
  // decides, so the loser can't redraw the Black Card or re-deal.
  it('lets only one of two racing starts through', async () => {
    const { service } = await buildLobby();

    const starts = await Promise.allSettled([
      service.startGame(ROOM_CODE, 'host'),
      service.startGame(ROOM_CODE, 'host')
    ]);

    expect(starts.map(start => start.status).sort()).toEqual([
      'fulfilled',
      'rejected'
    ]);
    const rejected = starts.find(start => start.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(
      BadRequestError
    );
  });
});

describe('RoomService.joinRoom', () => {
  it('rejects joining a FINISHED Room', async () => {
    const { service } = await buildService({
      room: makeRoom({ status: 'FINISHED' }),
      players: [],
      rounds: []
    });

    await expect(
      service.joinRoom({
        roomCode: ROOM_CODE,
        password: null,
        player: makePlayer()
      })
    ).rejects.toThrow(BadRequestError);
  });

  it('seats only one of two joins racing for the last seat', async () => {
    const { service, store } = await buildService({
      room: makeRoom({ status: 'LOBBY', maxPlayers: 2 }),
      players: [makePlayer({ id: 'host' })],
      rounds: []
    });

    const joins = await Promise.allSettled([
      service.joinRoom({
        roomCode: ROOM_CODE,
        password: null,
        player: makePlayer({ id: 'guest-a' })
      }),
      service.joinRoom({
        roomCode: ROOM_CODE,
        password: null,
        player: makePlayer({ id: 'guest-b' })
      })
    ]);

    expect(joins.map(join => join.status).sort()).toEqual([
      'fulfilled',
      'rejected'
    ]);
    expect(await store.players.getRoomPlayersByCode(ROOM_CODE)).toHaveLength(2);
  });
});
