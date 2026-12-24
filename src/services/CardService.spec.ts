import type { Room, WhiteCard } from '@/schemas';
import { describe, expect, it } from 'bun:test';
import type { BlackCard } from '@/repositories/cards';
import { InMemoryGameStore } from '@/repositories/game-store/InMemoryGameStore';
import { CardService } from './CardService';

const ROOM_CODE = 'ABC123';

function makeRoom(overrides: Partial<Room> = {}): Room {
  return {
    id: 'room-1',
    code: ROOM_CODE,
    maxPlayers: 8,
    maxPoints: 10,
    status: 'IN_PROGRESS',
    hostId: 'host-1',
    password: null,
    prevJudgeId: null,
    judgeId: 'judge-1',
    round: 1,
    pickedWhiteCards: [],
    pickedBlackCards: [],
    currentBlackCardId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  };
}

function white(id: string): WhiteCard {
  return { id, text: `white ${id}`, packId: 'base-pack' };
}

function black(id: string): BlackCard {
  return { id, text: `black ${id}`, pick: 1, packId: 'base-pack' };
}

async function buildService(args: {
  room?: Room;
  whiteCards?: WhiteCard[];
  blackCards?: BlackCard[];
}) {
  const store = new InMemoryGameStore({
    whiteCards: args.whiteCards ?? [],
    blackCards: args.blackCards ?? []
  });
  await store.rooms.create(args.room ?? makeRoom());
  const service = new CardService(ROOM_CODE, store.cards, store.rooms);
  return { service, rooms: store.rooms };
}

describe('CardService.getNewWhiteCards when the pool runs dry', () => {
  it('tops up from a restarted ledger instead of dealing short', async () => {
    const { service, rooms } = await buildService({
      room: makeRoom({ pickedWhiteCards: ['w1', 'w2'] }),
      whiteCards: [white('w1'), white('w2'), white('w3')]
    });

    const drawn = await service.getNewWhiteCards(2);

    expect(drawn.map(card => card.id)).toEqual(['w3', 'w1']);
    const room = await rooms.getRoomByCode(ROOM_CODE);
    expect(room?.pickedWhiteCards).toEqual(['w3', 'w1']);
  });
});

describe('CardService.getNewBlackCard', () => {
  it('reshuffles the discards, skipping the current card, once every card was shown', async () => {
    const { service, rooms } = await buildService({
      room: makeRoom({
        pickedBlackCards: ['b1', 'b2'],
        currentBlackCardId: 'b1'
      }),
      blackCards: [black('b1'), black('b2')]
    });

    const drawn = await service.getNewBlackCard();

    expect(drawn.id).toBe('b2');
    const room = await rooms.getRoomByCode(ROOM_CODE);
    expect(room?.pickedBlackCards).toEqual(['b2']);
  });
});
