/**
 * Browser origins the API trusts with credentialed requests: CORS answers them,
 * and the origin guard lets them send commands and open sockets.
 *
 * @example
 * allowedOrigins('production'); // ['https://caho.com.br']
 */
export function allowedOrigins(nodeEnv: string): string[] {
  return nodeEnv === 'production'
    ? ['https://caho.com.br']
    : ['http://localhost:3000'];
}
