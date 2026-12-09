import type { NextFunction, Request, Response } from 'express';

/** Applies response headers that are safe for the API's JSON endpoints. */
export function securityHeadersMiddleware(
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}
