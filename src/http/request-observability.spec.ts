import { fastifyErrorHandler } from '@/http/error-handler';
import { buildLogger } from '@/lib/logger';
import { FakeConsoleOutput } from '@/lib/logger.fakes';
import { TelemetryTestHarness } from '@/lib/telemetry.fakes';
import { fastifySensible } from '@fastify/sensible';
import { type FastifyBaseLogger, fastify } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  installHttpObservability
} from './request-observability';

let harness: TelemetryTestHarness;
beforeEach(() => {
  harness = new TelemetryTestHarness();
  harness.start();
});
afterEach(async () => {
  await harness.close();
});

function buildHttpHarness() {
  const output = new FakeConsoleOutput();
  const { logger } = buildLogger({ consoleOutput: output });
  const app = fastify({
    logger: logger as FastifyBaseLogger,
    disableRequestLogging: true,
    requestIdHeader: false
  }).withTypeProvider<ZodTypeProvider>();
  installHttpObservability(app);
  app.register(fastifySensible);
  app.setErrorHandler(fastifyErrorHandler);
  return { app, output };
}

describe('HTTP observability', () => {
  it('identifies unknown endpoints without logging query secrets', async () => {
    const { app, output } = buildHttpHarness();
    const response = await app.inject('/missing-endpoint?code=private-code');
    await app.close();
    expect(response.statusCode).toBe(404);
    expect(
      output.lines
        .map(line => JSON.parse(line))
        .find(record => record.event === 'http.request_completed')
    ).toMatchObject({
      route: 'unmatched',
      requestPath: '/missing-endpoint',
      statusCode: 404
    });
    expect(output.lines.join('')).not.toContain('private-code');
    const span = harness.exporter.getFinishedSpans()[0];
    expect(span.name).toBe('GET /missing-endpoint');
    expect(span.attributes).toMatchObject({
      'http.route': 'unmatched',
      'url.path': '/missing-endpoint',
      'http.response.status_code': 404
    });
    expect(JSON.stringify(span.attributes)).not.toContain('private-code');
  });
});
