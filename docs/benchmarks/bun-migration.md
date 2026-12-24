# Node 24 + pnpm → Bun 1.5

Measured on 2026-12-19, Apple M3 Pro (12 cores), Docker Desktop 29.8, arm64
images (the same architecture CI publishes). Baseline: commit `11abaaf`
(`node:24.15.0-alpine`, pnpm 10.33, tsup, vitest 1.6, tsc 5.5).

## Toolchain

| Step                                   | Node / pnpm             | Bun 1.5                        | Change      |
| -------------------------------------- | ----------------------- | ------------------------------ | ----------- |
| Install, empty cache                   | 3.55 s (`pnpm install`) | 2.58 s (`bun ci`)              | 1.4× faster |
| Install, warm cache, no `node_modules` | 1.62 s                  | 0.30 s                         | 5.4× faster |
| Unit specs (357 tests, 45 files)       | 2.04 s (`vitest run`)   | 0.85 s (`bun test --parallel`) | 2.4× faster |
| Type check (242 files)                 | 1.57 s (`tsc --noEmit`) | 0.10 s (`bun check`)           | ~15× faster |
| Production build                       | 0.33 s (tsup)           | 0.03 s (`Bun.build`)           | ~10× faster |
| Docker build, no cache                 | ~9.0 s                  | ~4.5 s                         | 2× faster   |
| Docker rebuild after a `src/` edit     | ~1.2 s                  | ~1.2 s                         | same        |
| Image size                             | 248 MB                  | 210 MB                         | −15%        |
| Runtime `node_modules`                 | 121 MB                  | 94 MB                          | −22%        |

Medians of three runs, except the cold install (one run).

## Runtime

`bench/runtime.sh` runs Postgres 16, Redis 7 and the API on a private Docker
network, with the API capped at 2 CPUs / 512 MB. k6 (`bench/http.k6.js`) runs
64 virtual users for 20 s after a 5 s warm-up. Each request forwards a random
client IP, so the per-IP rate limit never trips but its Redis counter still
runs. `/ping` is Fastify + Zod + rate limit; `/readyz` adds a Postgres
`SELECT 1` and a Redis `PING`. Each figure is the median of 5 interleaved
rounds. No request failed in any round.

| Metric                              | Node 24.15      | Bun 1.5.0      | Change      |
| ----------------------------------- | --------------- | -------------- | ----------- |
| Container start → first `/ping` 200 | 657 ms          | 440 ms         | −33%        |
| Idle memory                         | 51.1 MiB        | 56.3 MiB       | +10%        |
| `/ping` throughput                  | 15,312 req/s    | 30,550 req/s   | 2.0×        |
| `/ping` p50 / p99                   | 3.75 / 10.34 ms | 1.81 / 5.45 ms | −52% / −47% |
| `/ping` CPU used                    | 111%            | 76%            |             |
| `/ping` req/s per busy core         | 13,794          | 39,675         | 2.9×        |
| `/ping` peak memory                 | 76.5 MiB        | 96.3 MiB       | +26%        |
| `/readyz` throughput                | 9,877 req/s     | 21,260 req/s   | 2.2×        |
| `/readyz` p50 / p99                 | 6.09 / 12.96 ms | 2.58 / 8.88 ms | −58% / −31% |
| `/readyz` CPU used                  | 123%            | 101%           |             |
| `/readyz` req/s per busy core       | 7,839           | 20,843         | 2.7×        |
| `/readyz` peak memory               | 76.9 MiB        | 116.7 MiB      | +52%        |

Argon2id hashing (`bench/argon2.bench.mjs`, same `@node-rs/argon2` call and
pepper as `src/utils/password.ts`) costs the same on both runtimes: about 13 ms
per hash and 12–13 ms per verify.

Outside Docker, from spawn to the first `/ping` (9 runs): Node 369 ms, Bun 239 ms.

### Caveats

- k6 shares the Docker VM with the API. Results varied between rounds: Bun's
  `/readyz` ranged from 8.0k to 22.0k req/s. Bun never used its full 2 CPUs,
  so the load generator probably capped it and its throughput is a lower
  bound. Requests per busy core varies less between rounds than raw
  throughput does.
- Bun keeps more memory under load (JavaScriptCore collects garbage less
  eagerly). The peak is still under a quarter of the 512 MB cap.
  `bun --smol` made no measurable difference to memory in two rounds, so the
  image does not use it.

Reproduce:

```sh
bench/runtime.sh caho-api:bun bun 'bun --no-install dist/migrate.js' 'bun --no-install dist/server.js'
node bench/argon2.bench.mjs && bun bench/argon2.bench.mjs
```

## What changed

- **Package manager:** `bun.lock` was migrated from `pnpm-lock.yaml` with the
  same resolved versions. CI and the Dockerfile install with `bun ci`. The
  runtime image installs with `--production --omit=peer`, because Bun installs
  peers by default.
- **Tests:** `bun test --parallel` (one worker per core, each file isolated)
  replaces vitest. The specs needed no runtime changes, only the import
  (`vitest` → `bun:test`). Bun types `toEqual`/`toBe` strictly, so six
  assertions comparing nullable values now state their type explicitly, and one
  `vi.fn` uses Bun's single generic. The Postgres contract run is
  `bun run test:db`, which migrates once and then tests. Before, `vitest.setup.ts` migrated before every spec file.
- **Type check:** `bun check` (TypeScript 7.1 semantics) replaces `tsc`.
  TypeScript 7 removed `baseUrl`, so `paths` is now relative (`./src/*`).
- **Build:** `build.ts` (`Bun.build`) replaces tsup.
- **Runtime:** `oven/bun:1.5.0-alpine`. The app runs with `--no-install`, so a
  missing `node_modules` fails at startup instead of fetching packages.
- **Scripts:** `.env` is loaded natively (`bun run`, `--env-file`), which
  removed dotenv-cli. `bun --watch` replaces tsx. `bunfig.toml`
  `[run] bun = true` runs drizzle-kit on Bun.

## Observability parity

OpenTelemetry hooks module loading to patch pg, ioredis and undici. Under Bun,
probes exported the same spans as under Node for each of them:
`pg.connect`/`pg.query`, ioredis commands, and outbound `fetch` through
undici's diagnostics channel.

## Evaluated and rejected

- **`bun build --compile --bytecode` (single binary):** inlining dependencies
  skips the OTEL load hooks, so pg and ioredis spans disappear. The
  `createRequire('ioredis')` in `src/db/redis.ts` is also left out of the
  bundle, so the binary fails at boot. The binary was 152 MB.
- **CJS bytecode bundle:** pino-seq is ESM-only, and seq-logging uses
  top-level await.
- **`Bun.password`:** it has no secret (pepper) input. Every stored hash uses
  `PASSWORD_SECRET`, so none of them would verify. `@node-rs/argon2` runs as
  fast under Bun.
- **`Bun.sql`, `Bun.redis`, `Bun.serve`:** each replaces a library rather than
  a runtime. `Bun.sql` needs a newer drizzle driver. `Bun.redis` would have to
  cover the rate-limit plugin, keyspace pub/sub and OTEL spans. `Bun.serve`
  would replace Fastify. Each is a separate change with its own benchmark.
