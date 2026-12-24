import type { RoomEvent } from '@/contracts';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'bun:test';
import { buildLogger } from './logger';
import { FakeConsoleOutput } from './logger.fakes';
import { Pubsub } from './pub-sub';
import { FakeRedisPubsub } from './pub-sub.fakes';

const event: RoomEvent = {
  event: 'room.player-left',
  payload: { id: 'player-a' }
};
// Takes a path of its own through Pubsub: no trace, no debug log. ADR-0006.
const cursor: RoomEvent = {
  event: 'room.cursor-move',
  payload: { playerId: 'player-a', x: 0.5, y: -0.25 }
};

describe('CAHO Pub/Sub namespace', () => {
  it('prefixes room and player channels before publishing', async () => {
    const redis = new FakeRedisPubsub();
    const pubsub = new Pubsub(redis as unknown as Redis);
    await pubsub.publish('ABC123', event);
    await pubsub.publish('player-a', event);
    await pubsub.publish('ABC123', cursor);
    expect(redis.published).toEqual([
      { channel: 'caho:ABC123', message: JSON.stringify(event) },
      { channel: 'caho:player-a', message: JSON.stringify(event) },
      { channel: 'caho:ABC123', message: JSON.stringify(cursor) }
    ]);
  });

  // issue #26: one subscriber connection per app, not one per socket.
  it('shares one subscriber connection and unsubscribes a channel after its last receiver', async () => {
    const redis = new FakeRedisPubsub();
    const pubsub = new Pubsub(redis as unknown as Redis);
    const first = vi.fn();
    const second = vi.fn();
    const other = vi.fn();
    const stopFirst = await pubsub.subscribe('ABC123', first);
    const stopSecond = await pubsub.subscribe('ABC123', second);
    const stopOther = await pubsub.subscribe('player-a', other);
    const [connection] = redis.connections;
    expect(redis.connections).toHaveLength(1);
    expect(connection.subscribed).toEqual(['caho:ABC123', 'caho:player-a']);
    // The trace context travels between instances only, never to a Player.
    const traced = { ...event, __cahoTrace: { traceparent: '00-0-0-01' } };
    connection.emit('message', 'caho:player-a', JSON.stringify(traced));
    connection.emit('message', 'caho:ABC123', JSON.stringify(cursor));
    await vi.waitFor(() => expect(second.mock.calls).toEqual([[cursor]]));
    expect(first.mock.calls).toEqual([[cursor]]);
    expect(other.mock.calls).toEqual([[event]]);
    await stopFirst();
    expect(connection.unsubscribed).toEqual([]);
    await stopSecond();
    await stopOther();
    expect(connection.unsubscribed).toEqual(['caho:ABC123', 'caho:player-a']);
  });
});

describe('Pub/Sub observability', () => {
  it('logs malformed messages without their contents and catches callback failures', async () => {
    const redis = new FakeRedisPubsub();
    const output = new FakeConsoleOutput();
    const { logger } = buildLogger({ consoleOutput: output });
    const pubsub = new Pubsub(redis as unknown as Redis, logger);
    const unsubscribe = await pubsub.subscribe('ABC123', () => {
      throw new Error('send failed');
    });
    redis.connections[0].emit('message', 'caho:ABC123', '{private-message');
    redis.connections[0].emit('message', 'caho:ABC123', 'null');
    redis.connections[0].emit('message', 'caho:ABC123', JSON.stringify(event));
    await vi.waitFor(() => expect(output.lines).toHaveLength(3));
    expect(output.lines.join('')).not.toContain('private-message');
    expect(output.lines.map(line => JSON.parse(line).event)).toEqual([
      'pubsub.invalid_message',
      'pubsub.invalid_message',
      'pubsub.delivery_failed'
    ]);
    await unsubscribe();
  });

  it('logs publishing and subscribe failures', async () => {
    const redis = new FakeRedisPubsub();
    redis.publishError = new Error('publish failed');
    redis.subscribeError = new Error('subscribe failed');
    const output = new FakeConsoleOutput();
    const { logger } = buildLogger({ consoleOutput: output });
    const pubsub = new Pubsub(redis as unknown as Redis, logger);
    await expect(pubsub.publish('ABC123', event)).rejects.toThrow(
      'publish failed'
    );
    await expect(pubsub.subscribe('ABC123', () => {})).rejects.toThrow(
      'subscribe failed'
    );
    expect(output.lines.map(line => JSON.parse(line).event)).toEqual([
      'pubsub.publish_failed',
      'redis.subscription_failed'
    ]);
  });
});
