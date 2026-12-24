import { buildLogger } from '@/lib/logger';
import { FakeConsoleOutput } from '@/lib/logger.fakes';
import { afterEach, describe, expect, it, vi } from 'bun:test';
import { closeServerResources, runServer } from './runtime';
import { FakeServerProcess, FakeServerResources } from './runtime.fakes';

function buildRuntime(listen: () => Promise<string>) {
  const output = new FakeConsoleOutput();
  const { logger } = buildLogger({ consoleOutput: output });
  const resources = new FakeServerResources();
  const process = new FakeServerProcess();
  const runtime = { listen, resources, log: logger, process };
  return { runtime, resources, process, output };
}

const listening = () => Promise.resolve('http://0.0.0.0:8080');
const events = (output: FakeConsoleOutput) =>
  output.lines.map(line => JSON.parse(line).event);

afterEach(() => {
  vi.useRealTimers();
});

describe('server shutdown', () => {
  it('drains producers before traces and logs', async () => {
    const resources = new FakeServerResources();
    const { logger } = buildLogger({ consoleOutput: new FakeConsoleOutput() });
    expect(await closeServerResources(resources, logger)).toBe(true);
    expect(resources.closed).toEqual([
      'app',
      'database',
      'redis',
      'telemetry',
      'logs'
    ]);
  });
});

describe('runServer', () => {
  it('releases resources and sets a failing exit code when listen fails', async () => {
    const { runtime, resources, process, output } = buildRuntime(() =>
      Promise.reject(new Error('EADDRINUSE'))
    );
    await runServer(runtime);
    expect(resources.closed).toHaveLength(5);
    expect(process.exitCode).toBe(1);
    expect(process.exits).toEqual([]);
    expect(events(output)).toContain('server.startup_failed');
  });

  it('drains once on a signal and exits cleanly, ignoring repeats', async () => {
    const { runtime, resources, process, output } = buildRuntime(listening);
    await runServer(runtime);
    process.signal('SIGTERM');
    await vi.waitFor(() => expect(process.exits).toEqual([0]));
    process.signal('SIGINT');
    expect(resources.closed).toHaveLength(5);
    expect(events(output)).toEqual(['server.started', 'server.stopping']);
  });

  it('logs an uncaught exception, drains and exits with failure', async () => {
    const { runtime, resources, process, output } = buildRuntime(listening);
    await runServer(runtime);
    process.crash('uncaughtException', new Error('boom'));
    await vi.waitFor(() => expect(process.exits).toEqual([1]));
    expect(resources.closed).toHaveLength(5);
    expect(JSON.parse(output.lines[1])).toMatchObject({
      level: 60,
      event: 'process.uncaught_exception',
      err: { message: 'boom' }
    });
  });

  it('forces exit when shutdown outlives the deadline', async () => {
    vi.useFakeTimers();
    const { runtime, resources, process } = buildRuntime(listening);
    resources.hangStep = 'database';
    await runServer({ ...runtime, shutdownDeadlineMs: 50 });
    process.signal('SIGTERM');
    await vi.advanceTimersByTimeAsync(49);
    expect(process.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(process.exits).toEqual([1]);
  });
});
