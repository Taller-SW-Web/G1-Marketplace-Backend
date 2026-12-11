import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=()';

export const DEFAULT_API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

/**
 * Aplica cabeceras defensivas de seguridad (OWASP A05) a todas las respuestas del BFF.
 * Endpoints HTML propios (como `/docs`) pueden sobrescribir `Content-Security-Policy`
 * con una política estricta basada en hashes.
 */
export function securityHeadersMiddleware(
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  response.setHeader(
    'Strict-Transport-Security',
    'max-age=31536000; includeSubDomains',
  );
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', DEFAULT_PERMISSIONS_POLICY);
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Content-Security-Policy', DEFAULT_API_CSP);
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}
