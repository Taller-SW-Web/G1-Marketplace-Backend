import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { AttemptLimiter } from '../src/auth/attempt-limiter';
import { ApiError } from '../src/http/api-error';

/** OWASP A07 por HTTP: el sexto intento fallido recibe 429 y el mensaje no revela nada de la cuenta. */
describe('Límite de intentos de login por HTTP (OWASP A07)', () => {
  const saved = process.env.AUTH_RATE_LIMIT_ENABLED;
  const authService = { login: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    process.env.AUTH_RATE_LIMIT_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }, AttemptLimiter],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (saved === undefined) delete process.env.AUTH_RATE_LIMIT_ENABLED;
    else process.env.AUTH_RATE_LIMIT_ENABLED = saved;
  });

  beforeEach(() => {
    authService.login.mockReset();
  });

  const login = (correo: string) => request(app.getHttpServer()).post('/api/v1/auth/login').send({ correo, contrasena: 'incorrecta' });

  it('5 contraseñas incorrectas devuelven 401; la sexta devuelve 429 RATE_LIMITED con los segundos de espera', async () => {
    authService.login.mockRejectedValue(new ApiError(401, 'CREDENCIALES_INVALIDAS', 'Correo o contraseña incorrectos.'));

    for (let i = 0; i < 5; i += 1) await login('victima@example.com').expect(401);
    const blocked = await login('victima@example.com').expect(429);

    expect(blocked.body).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: expect.any(Number) });
    expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.body.retryAfterSeconds).toBeLessThanOrEqual(900);
    expect(authService.login).toHaveBeenCalledTimes(5);
  });

  it('el 429 es idéntico exista o no la cuenta: no permite averiguar qué correos están registrados', async () => {
    authService.login.mockRejectedValue(new ApiError(401, 'CREDENCIALES_INVALIDAS', 'Correo o contraseña incorrectos.'));
    for (let i = 0; i < 5; i += 1) await login('existe@example.com').expect(401);
    for (let i = 0; i < 5; i += 1) await login('no-existe@example.com').expect(401);

    const a = await login('existe@example.com').expect(429);
    const b = await login('no-existe@example.com').expect(429);

    expect(a.body.code).toBe(b.body.code);
    expect(a.body.message).toBe(b.body.message);
  });

  it('otra cuenta puede seguir iniciando sesión mientras una está bloqueada', async () => {
    authService.login.mockRejectedValue(new ApiError(401, 'CREDENCIALES_INVALIDAS', 'Correo o contraseña incorrectos.'));
    for (let i = 0; i < 5; i += 1) await login('bloqueada@example.com').expect(401);
    await login('bloqueada@example.com').expect(429);

    authService.login.mockResolvedValue({ accessToken: 'ok' });
    await login('otra@example.com').expect(200);
  });
});
