import type { PinoSeqStreamConfig } from 'pino-seq';
import { afterEach, describe, expect, it, vi } from 'bun:test';
import { buildLogger } from './logger';
import { FakeConsoleOutput, FakeSeqOutput } from './logger.fakes';

afterEach(() => {
  vi.useRealTimers();
});

vi.mock('pino-seq', async () => {
  const { FakeSeqOutput } = await import('./logger.fakes');
  return {
    createStream: vi.fn(
      (config: PinoSeqStreamConfig) => new FakeSeqOutput(config)
    )
  };
});

describe('logging policy', () => {
  it('redacts secrets and private game payloads from both log outputs', () => {
    const output = new FakeConsoleOutput();
    const { logger, seqStream } = buildLogger({
      seqUrl: 'http://seq:80',
      consoleOutput: output
    });
    logger.info(
      {
        password: 'private-password',
        token: 'private-token',
        path: '/ws/unknown?token=private-upgrade-token',
        payload: { cards: ['private-card'] },
        req: {
          headers: { authorization: 'private-header' },
          url: '/callback?code=private-code',
          body: { password: 'private-body' }
        },
        user: { email: 'private-email', sessionId: 'private-session' }
      },
      'safe event'
    );
    expect(output.lines.join('')).not.toMatch(/private-/);
    expect((seqStream as unknown as FakeSeqOutput).lines.join('')).not.toMatch(
      /private-/
    );
    expect(JSON.parse(output.lines[0]).password).toBe('[REDACTED]');
  });

  it('keeps error causes and stacks but drops driver-specific secret fields', () => {
    const output = new FakeConsoleOutput();
    const { logger, seqStream } = buildLogger({ consoleOutput: output });
    expect(seqStream).toBeNull();
    const err = Object.assign(
      new Error('query failed', { cause: new Error('connection lost') }),
      { detail: 'private-query-value', query: 'private-sql' }
    );
    logger.error({ err }, 'failure');
    const record = JSON.parse(output.lines[0]);
    expect(record.err.stack).toContain('connection lost');
    expect(output.lines.join('')).not.toMatch(/private-/);
  });

  it('bounds console-only export failures and reports suppressed repeat counts', () => {
    vi.useFakeTimers();
    const output = new FakeConsoleOutput();
    const { seqStream } = buildLogger({
      seqUrl: 'http://seq:80',
      consoleOutput: output
    });
    const fake = seqStream as unknown as FakeSeqOutput;
    for (let index = 0; index < 100; index++)
      fake.config.onError?.(new Error('private-api-key'));
    expect(output.lines).toHaveLength(1);
    vi.advanceTimersByTime(30000);
    fake.config.onError?.(new Error('private-api-key'));
    expect(JSON.parse(output.lines[1]).suppressedCount).toBe(99);
    expect(output.lines.join('')).not.toContain('private-api-key');
    expect(fake.lines).toHaveLength(0);
  });
});
