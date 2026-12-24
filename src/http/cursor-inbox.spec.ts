import { buildLogger } from '@/lib/logger';
import { FakeConsoleOutput } from '@/lib/logger.fakes';
import { FakeGameEventPublisher } from '@/services/IGameEventPublisher.fakes';
import { CursorBroadcaster } from '@/services/cursor/CursorBroadcaster';
import { FakeCursorSeats } from '@/services/cursor/CursorBroadcaster.fakes';
import { describe, expect, it } from 'bun:test';
import { CURSOR_MIN_INTERVAL_MS, CursorInbox } from './cursor-inbox';

// A clock the spec advances by hand, so throttling needs no real waiting.
class FakeClock {
  at = 1_000;
  now = (): number => this.at;
}

function buildInbox(playerId = 'player-a') {
  const publisher = new FakeGameEventPublisher();
  const seats = new FakeCursorSeats({
    'player-a': ['ABC123'],
    stranger: ['OTHER1']
  });
  const clock = new FakeClock();
  const { logger } = buildLogger({ consoleOutput: new FakeConsoleOutput() });
  const inbox = new CursorInbox(
    new CursorBroadcaster(seats, publisher),
    logger,
    'ABC123',
    playerId,
    clock.now
  );
  const events = () => publisher.published.map(({ event }) => event);
  return { inbox, clock, events };
}

const move = (x: number, y: number) =>
  JSON.stringify({ event: 'cursor.move', payload: { x, y } });

describe('CursorInbox', () => {
  it('drops moves faster than the minimum interval', async () => {
    const { inbox, clock, events } = buildInbox();
    await inbox.connected();
    inbox.receive(move(0, 0));
    clock.at += CURSOR_MIN_INTERVAL_MS - 1;
    inbox.receive(move(0.1, 0));
    clock.at += 1;
    inbox.receive(move(0.2, 0));
    expect(events().map(event => event.payload)).toEqual([
      { playerId: 'player-a', x: 0, y: 0 },
      { playerId: 'player-a', x: 0.2, y: 0 }
    ]);
  });

  it('hides only a shown cursor, once', async () => {
    const { inbox, events } = buildInbox();
    await inbox.connected();
    const hide = JSON.stringify({ event: 'cursor.hide' });
    inbox.receive(hide);
    inbox.receive(move(0, 0));
    inbox.receive(hide);
    inbox.receive(hide);
    await inbox.disconnected();
    expect(events().map(event => event.event)).toEqual([
      'room.cursor-move',
      'room.cursor-leave'
    ]);
  });

  it('ignores a signed-in User seated in another Room', async () => {
    const { inbox, events } = buildInbox('stranger');
    // Nothing is relayed while the lookup is still pending either.
    inbox.receive(move(0, 0));
    await inbox.connected();
    inbox.receive(move(0, 0));
    await inbox.disconnected();
    expect(events()).toEqual([]);
  });

  it('ignores keepalives, malformed and out-of-range messages', async () => {
    const { inbox, events } = buildInbox();
    await inbox.connected();
    inbox.receive('ping');
    inbox.receive(JSON.stringify({ event: 'room.started', payload: {} }));
    inbox.receive(move(5, 0));
    inbox.receive(
      JSON.stringify({ event: 'cursor.move', payload: { x: 'a' } })
    );
    expect(events()).toEqual([]);
  });
});
