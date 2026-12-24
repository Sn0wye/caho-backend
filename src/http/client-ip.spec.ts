import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'bun:test';
import {
  FORWARDED_CLIENT_IP_HEADER,
  FRONTEND_PROXY_SECRET_HEADER,
  clientIpResolver
} from './client-ip';

const SECRET = 'frontend-proxy-secret-0123456789abcdef';

function requestFrom(headers: Record<string, string>): FastifyRequest {
  return { ip: '203.0.113.7', headers } as unknown as FastifyRequest;
}

describe('clientIpResolver', () => {
  it('falls back to req.ip when the frontend forwards something that is not an IP', () => {
    const req = requestFrom({
      [FORWARDED_CLIENT_IP_HEADER]: 'evil, 1.2.3.4',
      [FRONTEND_PROXY_SECRET_HEADER]: SECRET
    });

    expect(clientIpResolver(SECRET)(req)).toBe('203.0.113.7');
  });

  it('ignores forwarded IPs when no secret is configured', () => {
    const req = requestFrom({
      [FORWARDED_CLIENT_IP_HEADER]: '198.51.100.1',
      [FRONTEND_PROXY_SECRET_HEADER]: ''
    });

    expect(clientIpResolver(undefined)(req)).toBe('203.0.113.7');
  });
});
