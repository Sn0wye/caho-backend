import { context, propagation, trace } from '@opentelemetry/api';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  SafeSpanExporter,
  type TelemetrySettings,
  buildTelemetry
} from './telemetry';
import {
  FakeOtlpReceiver,
  FakeSpanExporter,
  TelemetryTestHarness
} from './telemetry.fakes';

const settings: TelemetrySettings = {
  disabled: false,
  sampleRatio: 1,
  serviceName: 'caho-backend',
  serviceVersion: 'test',
  environment: 'test'
};
let harness: TelemetryTestHarness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe('safe trace export', () => {
  it('exports real SDK spans without query text, credentials or headers', async () => {
    harness = new TelemetryTestHarness();
    harness.start();
    const span = trace.getTracer('test').startSpan('pg.query:select', {
      attributes: {
        'db.statement': 'select secret',
        'db.query.text': 'select private',
        'db.postgresql.values': ['password'],
        'url.full': 'https://host/?code=secret',
        'http.request.header.authorization': 'Bearer secret',
        'db.system': 'postgresql',
        roomCode: 'ABC123'
      }
    });
    span.addEvent('metadata', { password: 'secret', safe: true });
    span.end();
    const fake = new FakeSpanExporter();
    const exporter = new SafeSpanExporter(fake, () => {});
    exporter.export(harness.exporter.getFinishedSpans(), () => {});
    const exported = fake.spans[0];
    expect(exported.spanContext()).toEqual(span.spanContext());
    expect(exported.ended).toBe(true);
    expect(exported.duration[0]).toBeGreaterThanOrEqual(0);
    expect(exported.attributes).toEqual({
      'db.system': 'postgresql',
      roomCode: 'ABC123'
    });
    expect(exported.events[0].attributes).toEqual({ safe: true });
    await exporter.shutdown();
    expect(fake.closed).toBe(true);
  });
});

let sdk: NodeSDK | null;
let receiver: FakeOtlpReceiver | undefined;
afterEach(async () => {
  await sdk?.shutdown();
  await receiver?.close();
  receiver = undefined;
  trace.disable();
  context.disable();
  propagation.disable();
});

describe('OTLP HTTP/protobuf export', () => {
  it('does not forward Seq credentials to an explicit collector endpoint', async () => {
    receiver = new FakeOtlpReceiver();
    const collectorUrl = await receiver.start();
    sdk = buildTelemetry(
      {
        ...settings,
        seqUrl: 'https://seq.example.com',
        seqApiKey: 'private-seq-key',
        tracesEndpoint: `${collectorUrl}/v1/traces`
      },
      () => {}
    );
    sdk?.start();
    trace.getTracer('export-test').startSpan('round.test').end();
    await sdk?.shutdown();
    sdk = null;
    expect(receiver.requests[0].path).toBe('/v1/traces');
    expect(receiver.requests[0].headers['x-seq-apikey']).toBeUndefined();
  });
});
