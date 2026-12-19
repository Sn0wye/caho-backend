import { rmSync } from 'node:fs';

// Production bundle for the Bun runtime (Dockerfile). Usage: `bun run build`.
//
// Only our source is bundled. Dependencies stay in node_modules because OTEL
// patches pg, ioredis and undici through module-load hooks: a dependency
// inlined into the bundle (or a `bun build --compile` binary) never passes
// through those hooks and its spans silently disappear. Splitting keeps the
// app's dependency imports in lazy chunks that src/server.ts loads only after
// telemetry.start().
//
// Identifiers are not minified: error class names become the `type` field of
// every logged error (src/lib/logger.ts).

/** Bundle src/server.ts and src/migrate.ts into dist/. Example: await buildServer(). */
export async function buildServer(): Promise<void> {
  rmSync('dist', { recursive: true, force: true });
  const result = await Bun.build({
    entrypoints: ['src/server.ts', 'src/migrate.ts'],
    outdir: 'dist',
    target: 'bun',
    format: 'esm',
    splitting: true,
    packages: 'external',
    sourcemap: 'linked',
    minify: { syntax: true, whitespace: true, identifiers: false }
  });
  if (result.success) return;
  for (const log of result.logs) console.error(log);
  throw new Error(`bun build failed with ${result.logs.length} log entries`);
}

if (import.meta.main) await buildServer();
