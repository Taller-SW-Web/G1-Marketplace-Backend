import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ApiError } from '../http/api-error';

/** Qué intentos se cuentan por separado. */
export type LimitScope = 'login' | 'otp' | 'recovery';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_SECONDS = 15 * 60;
/** Cota de la memoria: máximo de cuentas/sesiones con intentos fallidos en seguimiento a la vez. */
export const MAX_TRACKED_KEYS = 10_000;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * OWASP A07 (fallos de autenticación): freno a la adivinación de contraseñas y códigos.
 *
 * - Se limita por CUENTA (correo) y por SESIÓN de OTP, no por IP: el Backend recibe las
 *   solicitudes desde el servidor del Frontend, así que todas las personas llegarían con la misma IP.
 * - Login y OTP cuentan solo los intentos FALLIDOS y se reinician al acertar; recuperar contraseña
 *   cuenta cada solicitud (evita inundar un buzón).
 * - Al pasarse del límite responde 429 RATE_LIMITED con los segundos de espera, igual que Seguridad (G7),
 *   y nunca revela si la cuenta existe.
 * - Los contadores viven en memoria y las claves se guardan solo como hash. Se reinician al reiniciar
 *   el servicio; el límite fuerte sigue siendo el de Seguridad.
 * - La memoria está ACOTADA: como máximo MAX_TRACKED_KEYS claves activas. Al llenarse se descartan primero
 *   las vencidas y, si siguen faltando espacios, las más antiguas (las que vencen antes).
 * - Configurable con AUTH_RATE_LIMIT_MAX (5) y AUTH_RATE_LIMIT_WINDOW_SECONDS (900). En NODE_ENV=test está
 *   apagado salvo AUTH_RATE_LIMIT_ENABLED=true; AUTH_RATE_LIMIT_ENABLED=false lo apaga en cualquier entorno.
 */
@Injectable()
export class AttemptLimiter {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  private enabled(): boolean {
    const flag = process.env.AUTH_RATE_LIMIT_ENABLED;
    if (flag === 'true') return true;
    if (flag === 'false') return false;
    return process.env.NODE_ENV !== 'test';
  }

  private key(scope: LimitScope, raw: string): string {
    return createHash('sha256').update(`${scope}:${raw.trim().toLowerCase()}`).digest('hex');
  }

  private live(key: string, now: number) {
    const entry = this.attempts.get(key);
    if (entry && entry.resetAt <= now) {
      this.attempts.delete(key);
      return undefined;
    }
    return entry;
  }

  /** Lanza 429 si esta cuenta/sesión ya agotó sus intentos en la ventana actual. */
  assertAllowed(scope: LimitScope, raw: string | undefined): void {
    if (!raw || !this.enabled()) return;
    const now = Date.now();
    const entry = this.live(this.key(scope, raw), now);
    if (entry && entry.count >= positiveInt(process.env.AUTH_RATE_LIMIT_MAX, DEFAULT_MAX_ATTEMPTS)) {
      throw new ApiError(429, 'RATE_LIMITED', 'Espera antes de volver a intentarlo.', {
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      });
    }
  }

  /** Cuenta un intento fallido (o una solicitud, en recuperación). */
  registerFailure(scope: LimitScope, raw: string | undefined): void {
    if (!raw || !this.enabled()) return;
    const now = Date.now();
    const key = this.key(scope, raw);
    const existing = this.live(key, now);
    if (!existing) this.makeRoom(now);
    const entry = existing ?? {
      count: 0,
      resetAt: now + positiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_SECONDS, DEFAULT_WINDOW_SECONDS) * 1000,
    };
    entry.count += 1;
    this.attempts.set(key, entry);
  }

  /** Claves en seguimiento ahora mismo (nunca supera MAX_TRACKED_KEYS). */
  get trackedKeys(): number {
    return this.attempts.size;
  }

  /** Borra el contador cuando la persona acierta. */
  reset(scope: LimitScope, raw: string | undefined): void {
    if (!raw) return;
    this.attempts.delete(this.key(scope, raw));
  }

  /**
   * Garantiza lugar para UNA clave nueva sin pasar de MAX_TRACKED_KEYS: descarta las vencidas y, si aún no
   * alcanza, las más antiguas. Todas las ventanas duran lo mismo, así que las más antiguas son las que vencen antes.
   */
  private makeRoom(now: number): void {
    if (this.attempts.size < MAX_TRACKED_KEYS) return;
    for (const [key, entry] of this.attempts) if (entry.resetAt <= now) this.attempts.delete(key);
    for (const key of this.attempts.keys()) {
      if (this.attempts.size < MAX_TRACKED_KEYS) break;
      this.attempts.delete(key);
    }
  }
}
