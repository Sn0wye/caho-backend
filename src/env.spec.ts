import { afterEach, describe, expect, it, vi } from 'bun:test';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('optional settings', () => {
  // Compose files pass unset variables as empty strings, not as missing ones.
  it('starts without telemetry when its settings are empty', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('SEQ_URL', '');
    vi.stubEnv('SEQ_API_KEY', '');
    vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', '');
    vi.resetModules();
    const { env } = await import('./env');
    expect(env.SEQ_URL).toBeUndefined();
    expect(env.SEQ_API_KEY).toBeUndefined();
    expect(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBeUndefined();
  });

  it('keeps a host-only cookie when COOKIE_DOMAIN is empty', async () => {
    vi.stubEnv('COOKIE_DOMAIN', '');
    vi.resetModules();
    const { env } = await import('./env');
    expect(env.COOKIE_DOMAIN).toBeUndefined();
  });
});
