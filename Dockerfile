FROM oven/bun:1.5.0-alpine AS base
WORKDIR /app

FROM base AS prod-deps
COPY package.json bun.lock bunfig.toml ./
# CI exports ordinary layers; cache mounts disappear with ephemeral runners.
# `bun ci` = frozen lockfile. Untrusted lifecycle scripts stay blocked (Bun's
# default); none are needed.
# --omit=peer: Bun installs peers by default, which dragged typescript,
# bun-types and drizzle's unused mysql2 driver into the runtime (127 -> 94 MB).
RUN bun ci --production --omit=peer

FROM base AS builder
# The bundle keeps every dependency external (build.ts), so building needs
# only the source and tsconfig paths, not an install.
COPY package.json tsconfig.json build.ts ./
COPY src ./src
RUN bun run build

FROM base AS runner
ENV NODE_ENV=production
EXPOSE 8080
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
# Read at startup by dist/migrate.js in the runtime image.
COPY migrations ./migrations
COPY package.json ./
USER bun
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=3 \
  CMD wget -q -T 3 -O /dev/null http://127.0.0.1:8080/ping || exit 1
# Failed migrations must stop startup; exec lets Bun receive container signals.
# --no-install: never fetch packages at runtime if node_modules goes missing.
CMD ["sh", "-c", "bun --no-install dist/migrate.js && exec bun --no-install dist/server.js"]
