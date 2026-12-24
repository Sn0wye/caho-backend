/* global __ENV -- set by k6 */
import { check } from 'k6';
import http from 'k6/http';

// Closed-model load against one route. Each request forwards a random client
// IP through the frontend-proxy headers (src/http/client-ip.ts), so the
// 300/min per-IP rate limit never trips but every request still pays for its
// Redis counter, like real traffic.
export const options = {
  vus: Number(__ENV.VUS ?? 64),
  duration: __ENV.DURATION ?? '20s',
  discardResponseBodies: true,
  summaryTrendStats: ['avg', 'p(50)', 'p(90)', 'p(99)', 'max']
};

function randomClientIp() {
  const octet = () => Math.floor(Math.random() * 256);
  return `10.${octet()}.${octet()}.${octet()}`;
}

export default function () {
  const res = http.get(__ENV.TARGET, {
    headers: {
      'x-caho-proxy-secret': __ENV.PROXY_SECRET,
      'x-caho-client-ip': randomClientIp()
    }
  });
  check(res, { 'status is 200': r => r.status === 200 });
}
