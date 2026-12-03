import { AttemptLimiter, MAX_TRACKED_KEYS } from './attempt-limiter';
import { ApiError } from '../http/api-error';

const KEYS = ['AUTH_RATE_LIMIT_ENABLED', 'AUTH_RATE_LIMIT_MAX', 'AUTH_RATE_LIMIT_WINDOW_SECONDS'] as const;

describe('AttemptLimiter (OWASP A07: límite de intentos)', () => {
  const saved: Record<string, string | undefined> = {};
  let limiter: AttemptLimiter;

  beforeEach(() => {
    KEYS.forEach((key) => { saved[key] = process.env[key]; delete process.env[key]; });
    process.env.AUTH_RATE_LIMIT_ENABLED = 'true';
    jest.useFakeTimers().setSystemTime(new Date('2026-12-04T12:00:00Z'));
    limiter = new AttemptLimiter();
  });

  afterEach(() => {
    jest.useRealTimers();
    KEYS.forEach((key) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    });
  });

  const fail = (times: number, scope: 'login' | 'otp' | 'recovery' = 'login', who = 'ana@example.com') => {
    for (let i = 0; i < times; i += 1) limiter.registerFailure(scope, who);
  };

  it('permite hasta 5 intentos fallidos y a partir del siguiente responde 429 RATE_LIMITED', () => {
    fail(4);
    expect(() => limiter.assertAllowed('login', 'ana@example.com')).not.toThrow();
    fail(1);

    let error: unknown;
    try { limiter.assertAllowed('login', 'ana@example.com'); } catch (e) { error = e; }

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(429);
    expect((error as ApiError).getResponse()).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 900 });
  });

  it('el mensaje de bloqueo es neutro: no dice si la cuenta existe ni cuántos intentos quedan', () => {
    fail(5);
    let error: ApiError | undefined;
    try { limiter.assertAllowed('login', 'ana@example.com'); } catch (e) { error = e as ApiError; }

    expect(JSON.stringify(error?.getResponse())).not.toMatch(/existe|registrad|cuenta|quedan|intentos restantes/i);
  });

  it('informa los segundos de espera que faltan y libera a la persona al terminar la ventana', () => {
    fail(5);
    jest.advanceTimersByTime(10 * 60 * 1000);

    let error: ApiError | undefined;
    try { limiter.assertAllowed('login', 'ana@example.com'); } catch (e) { error = e as ApiError; }
    expect((error?.getResponse() as { retryAfterSeconds: number }).retryAfterSeconds).toBe(300);

    jest.advanceTimersByTime(5 * 60 * 1000 + 1000);
    expect(() => limiter.assertAllowed('login', 'ana@example.com')).not.toThrow();
  });

  it('acertar reinicia el contador', () => {
    fail(4);
    limiter.reset('login', 'ana@example.com');
    fail(4);

    expect(() => limiter.assertAllowed('login', 'ana@example.com')).not.toThrow();
  });

  it('cada cuenta y cada tipo de intento llevan su propio contador', () => {
    fail(5, 'login', 'ana@example.com');

    expect(() => limiter.assertAllowed('login', 'beto@example.com')).not.toThrow();
    expect(() => limiter.assertAllowed('otp', 'ana@example.com')).not.toThrow();
    expect(() => limiter.assertAllowed('login', 'ana@example.com')).toThrow(ApiError);
  });

  it('trata igual el correo con mayúsculas o espacios', () => {
    fail(5, 'login', '  ANA@Example.com ');

    expect(() => limiter.assertAllowed('login', 'ana@example.com')).toThrow(ApiError);
  });

  it('respeta el límite y la ventana configurados', () => {
    process.env.AUTH_RATE_LIMIT_MAX = '2';
    process.env.AUTH_RATE_LIMIT_WINDOW_SECONDS = '60';
    fail(2);

    let error: ApiError | undefined;
    try { limiter.assertAllowed('login', 'ana@example.com'); } catch (e) { error = e as ApiError; }
    expect((error?.getResponse() as { retryAfterSeconds: number }).retryAfterSeconds).toBe(60);
  });

  it('ignora valores de configuración inválidos y usa los de fábrica', () => {
    process.env.AUTH_RATE_LIMIT_MAX = 'abc';
    process.env.AUTH_RATE_LIMIT_WINDOW_SECONDS = '-5';
    fail(5);

    expect(() => limiter.assertAllowed('login', 'ana@example.com')).toThrow(ApiError);
  });

  describe('memoria acotada', () => {
    const uniqueFailures = (count: number, prefix = 'u') => {
      for (let i = 0; i < count; i += 1) limiter.registerFailure('login', `${prefix}${i}@example.com`);
    };

    it('con más claves únicas que el máximo nunca supera la cota: descarta las más antiguas', () => {
      uniqueFailures(MAX_TRACKED_KEYS + 2500);

      expect(limiter.trackedKeys).toBe(MAX_TRACKED_KEYS);
    });

    it('una cuenta reciente sigue limitada aunque la memoria se haya llenado de claves únicas', () => {
      uniqueFailures(MAX_TRACKED_KEYS + 100);
      fail(5, 'login', 'victima@example.com');

      expect(() => limiter.assertAllowed('login', 'victima@example.com')).toThrow(ApiError);
      expect(limiter.trackedKeys).toBeLessThanOrEqual(MAX_TRACKED_KEYS);
    });

    it('al llenarse descarta primero las vencidas y conserva las activas', () => {
      uniqueFailures(MAX_TRACKED_KEYS - 1, 'viejo');
      jest.advanceTimersByTime(10 * 60 * 1000);
      fail(5, 'login', 'activa@example.com');
      expect(limiter.trackedKeys).toBe(MAX_TRACKED_KEYS);

      jest.advanceTimersByTime(6 * 60 * 1000); // las 'viejo' vencen; 'activa' sigue vigente
      limiter.registerFailure('login', 'nueva@example.com');

      expect(limiter.trackedKeys).toBe(2);
      expect(() => limiter.assertAllowed('login', 'activa@example.com')).toThrow(ApiError);
    });

    it('los contadores de una misma clave no consumen lugar extra', () => {
      fail(50, 'login', 'ana@example.com');

      expect(limiter.trackedKeys).toBe(1);
    });
  });

  it('sin identificador no cuenta ni bloquea', () => {
    for (let i = 0; i < 10; i += 1) limiter.registerFailure('otp', undefined);

    expect(() => limiter.assertAllowed('otp', undefined)).not.toThrow();
    expect(() => limiter.assertAllowed('otp', '')).not.toThrow();
  });

  it('en pruebas (NODE_ENV=test) está apagado por defecto, y se puede apagar en cualquier entorno', () => {
    delete process.env.AUTH_RATE_LIMIT_ENABLED;
    expect(process.env.NODE_ENV).toBe('test');
    fail(20);
    expect(() => limiter.assertAllowed('login', 'ana@example.com')).not.toThrow();

    process.env.AUTH_RATE_LIMIT_ENABLED = 'false';
    fail(20);
    expect(() => limiter.assertAllowed('login', 'ana@example.com')).not.toThrow();
  });
});
