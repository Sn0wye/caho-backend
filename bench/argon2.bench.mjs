// Password hashing cost per runtime: the same @node-rs/argon2 call as
// src/utils/password.ts (Argon2id + PASSWORD_SECRET pepper), run under Node and
// Bun to measure N-API overhead on the sign-in hot path.
// Usage: node bench/argon2.bench.mjs && bun bench/argon2.bench.mjs
import { hash, verify } from '@node-rs/argon2';

const ROUNDS = 30;
const secret = new Uint8Array(Buffer.from('bench-password-secret'));

async function timeEach(label, operation) {
  const startedAt = performance.now();
  for (let i = 0; i < ROUNDS; i++) await operation(i);
  const perCallMs = (performance.now() - startedAt) / ROUNDS;
  return { [label]: Math.round(perCallMs * 10) / 10 };
}

const digest = await hash('correct horse battery staple', { secret });
const runtime =
  typeof Bun === 'undefined' ? `node ${process.version}` : `bun ${Bun.version}`;
console.log(
  JSON.stringify({
    runtime,
    ...(await timeEach('hash_ms', i => hash(`password-${i}`, { secret }))),
    ...(await timeEach('verify_ms', () =>
      verify(digest, 'correct horse battery staple', { secret })
    ))
  })
);
