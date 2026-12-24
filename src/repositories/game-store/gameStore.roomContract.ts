import { BlackCardDeck } from '@/services/room/BlackCardDeck';
import { WhiteCardDealer } from '@/services/room/WhiteCardDealer';
import { expect, it } from 'bun:test';
import {
  type GameStoreHarness,
  ROOM_CODE,
  makePlayer,
  makeRoom,
  makeRound,
  openWithRounds,
  seedGame
} from './gameStore.fixtures';

// The Room, Player and card-draw half of the IGameStore contract; wired in by
// describeGameStoreContract. See issue #24.

/**
 * Card draws as Room side effects: a drawn Black Card becomes current and is
 * recorded so it doesn't repeat; dealt White Cards join the Room's ledger.
 *
 * @example
 * describeCardDraws(harness); // inside describeGameStoreContract
 */
// biome-ignore lint/suspicious/noExportsInTest: part of the shared contract suite.
export function describeCardDraws(harness: GameStoreHarness): void {
  it('dealing White Cards records them on the Room so they do not repeat', async () => {
    const store = await harness.open();
    await seedGame(store, { room: makeRoom() }, harness.users);
    const dealer = new WhiteCardDealer(store);

    const first = await dealer.dealWhiteCards(ROOM_CODE, 2);
    const second = await dealer.dealWhiteCards(ROOM_CODE, 2);

    const dealtIds = [...first, ...second].map(card => card.id).sort();
    expect(dealtIds).toEqual(['w1', 'w2', 'w3', 'w4']);
    const room = await store.rooms.getRoomByCode(ROOM_CODE);
    expect([...(room?.pickedWhiteCards ?? [])].sort()).toEqual(dealtIds);
    // The draw is random, so the deals above can differ by luck; this can't.
    expect(
      await store.cards.drawWhiteCards({ count: 4, excludeIds: dealtIds })
    ).toEqual([]);
  });

  it('drawing a Black Card makes it the Room current Black Card', async () => {
    const store = await harness.open();
    await seedGame(
      store,
      { room: makeRoom({ currentBlackCardId: null, pickedBlackCards: [] }) },
      harness.users
    );

    const drawn = await new BlackCardDeck(store).drawBlackCard(ROOM_CODE);

    const room = await store.rooms.getRoomByCode(ROOM_CODE);
    expect(room?.currentBlackCardId).toBe(drawn.id);
    expect(room?.pickedBlackCards).toEqual([drawn.id]);
    expect(
      await new BlackCardDeck(store).findBlackCard(ROOM_CODE, drawn.id)
    ).toEqual(drawn);
  });
}

/**
 * Room and Player rows: Code-keyed updates, join defaults, writable columns,
 * scoring and Ranking, Leave, unique Round numbers and the public lobby list.
 *
 * @example
 * describeRoomsAndPlayers(harness); // inside describeGameStoreContract
 */
// biome-ignore lint/suspicious/noExportsInTest: part of the shared contract suite.
export function describeRoomsAndPlayers(harness: GameStoreHarness): void {
  it('scores, resets ready flags and ranks Players by score', async () => {
    const store = await harness.open();
    await seedGame(
      store,
      {
        room: makeRoom(),
        players: [
          makePlayer({ id: 'player-a', score: 1, isReady: true }),
          makePlayer({ id: 'player-b', score: 2, isReady: true })
        ]
      },
      harness.users
    );

    await store.players.incrementPlayerScore({
      roomCode: ROOM_CODE,
      playerId: 'player-a',
      by: 2
    });
    await store.players.setPlayersAsUnready(ROOM_CODE);

    const ranking = await store.ranking.getRankingByRoomCode(ROOM_CODE);
    expect(ranking.map(({ id, score }) => ({ id, score }))).toEqual([
      { id: 'player-a', score: 3 },
      { id: 'player-b', score: 2 }
    ]);
    const players = await store.players.getRoomPlayersByCode(ROOM_CODE);
    expect(players.some(player => player.isReady)).toBe(false);
  });

  it('removes only the Player who Leaves and keeps their Played Cards readable', async () => {
    const store = await harness.open();
    await seedGame(
      store,
      {
        room: makeRoom(),
        players: [
          makePlayer({ id: 'player-a', username: 'Ana', avatarUrl: 'https://a.test/ana.png' }),
          makePlayer({ id: 'player-b' })
        ],
        rounds: [makeRound()],
        playedCards: [
          { roundId: 'round-1', playerId: 'player-a', whiteCardIds: ['w1'] }
        ]
      },
      harness.users
    );

    await store.players.deletePlayerFromRoom(ROOM_CODE, 'player-a');

    const remaining = await store.players.getRoomPlayersByCode(ROOM_CODE);
    expect(remaining.map(player => player.id)).toEqual(['player-b']);
    const [playedCards] = await store.playedCards.findByRoomCodeAndRoundNumber(
      ROOM_CODE,
      1
    );
    expect(playedCards.player).toEqual({
      id: 'player-a',
      username: 'Ana',
      avatarUrl: 'https://a.test/ana.png'
    });
  });

  it('allows one Round per number in a Room', async () => {
    const store = await openWithRounds(harness, [
      makeRound({ id: 'round-1', roundNumber: 1 })
    ]);

    await expect(
      store.rounds.create(makeRound({ id: 'round-dup', roundNumber: 1 }))
    ).rejects.toThrow();
    expect((await store.rounds.find(ROOM_CODE, 1))?.id).toBe('round-1');
  });

  it('lists every LOBBY Room with its head count, Host and lock', async () => {
    const store = await harness.open();
    const lobby = {
      status: 'LOBBY' as const,
      hostId: 'player-a',
      judgeId: null
    };
    await seedGame(
      store,
      {
        room: makeRoom({ ...lobby, id: 'r-open', code: 'OPEN01' }),
        players: [makePlayer({ id: 'player-a', username: 'Ana' })]
      },
      harness.users
    );
    await seedGame(
      store,
      {
        room: makeRoom({
          ...lobby,
          id: 'r-lock',
          code: 'LOCK01',
          password: 'secret'
        })
      },
      harness.users
    );
    await seedGame(
      store,
      { room: makeRoom({ id: 'r-live', code: 'LIVE01', hostId: 'player-a' }) },
      harness.users
    );

    const listed = await store.rooms.listLobbyRooms();
    expect(listed.sort((a, b) => a.code.localeCompare(b.code))).toEqual([
      {
        id: 'r-lock',
        code: 'LOCK01',
        maxPlayers: 10,
        maxPoints: 5,
        playerCount: 0,
        hostUsername: 'Ana',
        hasPassword: true
      },
      {
        id: 'r-open',
        code: 'OPEN01',
        maxPlayers: 10,
        maxPoints: 5,
        playerCount: 1,
        hostUsername: 'Ana',
        hasPassword: false
      }
    ]);
  });
}
