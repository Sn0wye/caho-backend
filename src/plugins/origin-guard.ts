import { verifyRequestOrigin } from '@/auth/verify-origin';
import { ForbiddenError } from '@/errors';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fastifyPlugin } from 'fastify-plugin';

// The session cookie is SameSite=Lax on the parent domain (COOKIE_DOMAIN), so
// any *.caho.com.br page is same-site and the browser attaches it to that
// page's POSTs and WebSocket handshakes. CORS only hides the response; the
// command still runs. This guard rejects those requests by their Origin.
// Replaces the disabled csrf plugin, which compared Origin to the API's own
// Host (so the real frontend failed) and never sent its 403.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Whether a request's Origin may act with the caller's cookie: one of
 * `allowed`, or the API's own origin (Swagger UI). A missing Origin passes:
 * browsers always send one on POSTs and WebSocket handshakes, and the clients
 * that omit it (the frontend's server, curl) are not cookie-riding pages.
 *
 * @example
 * isTrustedOrigin('https://caho.com.br', 'api.caho.com.br', ['https://caho.com.br']); // true
 */
export function isTrustedOrigin(
  origin: string | undefined,
  host: string | undefined,
  allowed: string[]
): boolean {
  if (origin === undefined) return true;
  if (allowed.includes(origin)) return true;
  return host !== undefined && verifyRequestOrigin(origin, [host]);
}

/**
 * Whether the request can change state or open a socket, so its Origin counts.
 *
 * @example
 * needsOriginCheck(req); // true for POST /rooms/join
 */
export function needsOriginCheck(req: FastifyRequest): boolean {
  if (!SAFE_METHODS.has(req.method)) return true;
  return req.headers.upgrade?.toLowerCase() === 'websocket';
}

/**
 * Rejects state-changing requests and WebSocket upgrades from untrusted
 * browser origins with 403.
 *
 * @example
 * app.register(originGuard, { allowedOrigins: allowedOrigins(env.NODE_ENV) });
 */
export const originGuard = fastifyPlugin(
  async (app: FastifyInstance, opts: { allowedOrigins: string[] }) => {
    app.addHook('onRequest', async req => {
      if (!needsOriginCheck(req)) return;
      const { origin, host } = req.headers;
      if (isTrustedOrigin(origin, host, opts.allowedOrigins)) return;
      req.log.warn(
        { event: 'http.origin_rejected', origin },
        'Request origin rejected'
      );
      throw new ForbiddenError(
        `Origem ${origin} não permitida; esperado uma de: ${opts.allowedOrigins.join(', ')}.`
      );
    });
  },
  { name: 'origin-guard', fastify: '4.x' }
);
