import { AuthController } from './auth.controller';
import { AccountController } from './account.controller';
import { AttemptLimiter } from './attempt-limiter';
import { ApiError } from '../http/api-error';

/** A07: el límite de intentos aplicado a login, código OTP y recuperación de contraseña. */
describe('Límite de intentos en los endpoints de acceso (OWASP A07)', () => {
  const saved = process.env.AUTH_RATE_LIMIT_ENABLED;
  const wrongPassword = () => new ApiError(401, 'CREDENCIALES_INVALIDAS', 'Correo o contraseña incorrectos.');
  const invalidCode = () => new ApiError(401, 'CODIGO_INVALIDO', 'El código no es válido.');
  const response = { append: jest.fn() };
  const request = (cookie?: string) => ({ headers: { cookie } });
  let limiter: AttemptLimiter;

  beforeEach(() => {
    process.env.AUTH_RATE_LIMIT_ENABLED = 'true';
    limiter = new AttemptLimiter();
  });

  afterAll(() => {
    if (saved === undefined) delete process.env.AUTH_RATE_LIMIT_ENABLED;
    else process.env.AUTH_RATE_LIMIT_ENABLED = saved;
  });

  describe('POST /auth/login', () => {
    const credentials = (correo: string) => ({ correo, contrasena: 'x' });

    it('tras 5 contraseñas incorrectas responde 429 sin volver a consultar a Seguridad', async () => {
      const auth = { login: jest.fn().mockRejectedValue(wrongPassword()) };
      const controller = new AuthController(auth as never, undefined, limiter);

      for (let i = 0; i < 5; i += 1) {
        await expect(controller.login(credentials('ana@example.com'), request() as never, response)).rejects.toMatchObject({ status: 401 });
      }
      await expect(controller.login(credentials('ana@example.com'), request() as never, response))
        .rejects.toMatchObject({ status: 429, response: { code: 'RATE_LIMITED' } });

      expect(auth.login).toHaveBeenCalledTimes(5);
    });

    it('otra cuenta no se ve afectada por el bloqueo de la primera', async () => {
      const auth = { login: jest.fn().mockRejectedValue(wrongPassword()) };
      const controller = new AuthController(auth as never, undefined, limiter);
      for (let i = 0; i < 5; i += 1) await controller.login(credentials('ana@example.com'), request() as never, response).catch(() => undefined);

      await expect(controller.login(credentials('beto@example.com'), request() as never, response)).rejects.toMatchObject({ status: 401 });
    });

    it('un acierto reinicia el contador: los intentos fallidos no se acumulan entre sesiones correctas', async () => {
      const auth = { login: jest.fn() };
      const controller = new AuthController(auth as never, undefined, limiter);
      auth.login.mockRejectedValue(wrongPassword());
      for (let i = 0; i < 4; i += 1) await controller.login(credentials('ana@example.com'), request() as never, response).catch(() => undefined);

      auth.login.mockResolvedValueOnce({ accessToken: 'ok' });
      await expect(controller.login(credentials('ana@example.com'), request() as never, response)).resolves.toEqual({ accessToken: 'ok' });

      auth.login.mockRejectedValue(wrongPassword());
      for (let i = 0; i < 4; i += 1) {
        await expect(controller.login(credentials('ana@example.com'), request() as never, response)).rejects.toMatchObject({ status: 401 });
      }
    });

    it('funciona igual con el flujo de sesión de Seguridad (G7)', async () => {
      const sessions = { enabled: () => true, login: jest.fn().mockRejectedValue(wrongPassword()) };
      const controller = new AuthController({} as never, sessions as never, limiter);

      for (let i = 0; i < 5; i += 1) await controller.login(credentials('ana@example.com'), request() as never, response).catch(() => undefined);
      await expect(controller.login(credentials('ana@example.com'), request() as never, response)).rejects.toMatchObject({ status: 429 });

      expect(sessions.login).toHaveBeenCalledTimes(5);
    });

    it('los errores que no son de credenciales (por ejemplo, Seguridad caído) no consumen intentos', async () => {
      const auth = { login: jest.fn().mockRejectedValue(new ApiError(503, 'AUTH_UNAVAILABLE', 'No disponible.')) };
      const controller = new AuthController(auth as never, undefined, limiter);

      for (let i = 0; i < 10; i += 1) {
        await expect(controller.login(credentials('ana@example.com'), request() as never, response)).rejects.toMatchObject({ status: 503 });
      }
    });
  });

  describe('POST /auth/otp/verificar', () => {
    // Igual que G7SessionService.cookie(request, true): el valor de g1_challenge solo si hay exactamente una.
    const challengeOf = (req: { headers: { cookie?: string } }) => {
      const found = req.headers.cookie?.split(';').map((part) => part.trim()).filter((part) => part.startsWith('g1_challenge='));
      return found?.length === 1 ? found[0].slice('g1_challenge='.length) : undefined;
    };
    const sessionsWith = (otp: jest.Mock) => ({ enabled: () => true, otp, cookie: challengeOf });

    it('tras 5 códigos incorrectos en la misma sesión responde 429', async () => {
      const otp = jest.fn().mockRejectedValue(invalidCode());
      const controller = new AuthController({} as never, sessionsWith(otp) as never, limiter);

      for (let i = 0; i < 5; i += 1) {
        await expect(controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=sesion-1') as never, response)).rejects.toMatchObject({ status: 401 });
      }
      await expect(controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=sesion-1') as never, response))
        .rejects.toMatchObject({ status: 429, response: { code: 'RATE_LIMITED' } });

      expect(otp).toHaveBeenCalledTimes(5);
    });

    it('otra sesión no se ve afectada', async () => {
      const otp = jest.fn().mockRejectedValue(invalidCode());
      const controller = new AuthController({} as never, sessionsWith(otp) as never, limiter);
      for (let i = 0; i < 5; i += 1) await controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=sesion-1') as never, response).catch(() => undefined);

      await expect(controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=sesion-2') as never, response)).rejects.toMatchObject({ status: 401 });
    });

    it('variar cookies irrelevantes NO da un contador nuevo: el límite sigue ligado a la cookie del desafío', async () => {
      const otp = jest.fn().mockRejectedValue(invalidCode());
      const controller = new AuthController({} as never, sessionsWith(otp) as never, limiter);

      for (let i = 0; i < 5; i += 1) {
        await controller.verifyOtp({ codigo: '000000' }, request(`g1_challenge=sesion-1; analitica=${i}`) as never, response).catch(() => undefined);
      }
      await expect(controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=sesion-1; analitica=999; otra=zzz') as never, response))
        .rejects.toMatchObject({ status: 429, response: { code: 'RATE_LIMITED' } });
      await expect(controller.verifyOtp({ codigo: '000000' }, request('otra=zzz; g1_challenge=sesion-1') as never, response))
        .rejects.toMatchObject({ status: 429 });

      expect(otp).toHaveBeenCalledTimes(5);
    });

    it('con la cookie del desafío duplicada (ambigua) no se cuenta: esa solicitud no llega a validar ningún código', async () => {
      const otp = jest.fn().mockRejectedValue(invalidCode());
      const controller = new AuthController({} as never, sessionsWith(otp) as never, limiter);

      for (let i = 0; i < 8; i += 1) {
        await expect(controller.verifyOtp({ codigo: '000000' }, request('g1_challenge=a; g1_challenge=b') as never, response))
          .rejects.toMatchObject({ status: 401 });
      }
    });

    it('sin cookie de sesión no se limita (la solicitud igual será rechazada por no tener sesión)', async () => {
      const otp = jest.fn().mockRejectedValue(invalidCode());
      const controller = new AuthController({} as never, sessionsWith(otp) as never, limiter);

      for (let i = 0; i < 8; i += 1) {
        await expect(controller.verifyOtp({ codigo: '000000' }, request() as never, response)).rejects.toMatchObject({ status: 401 });
      }
    });
  });

  describe('POST /password/recuperar', () => {
    it('cada solicitud cuenta: la sexta para el mismo correo responde 429', () => {
      const account = { recover: jest.fn().mockResolvedValue(undefined) };
      const controller = new AccountController(account as never, limiter);

      for (let i = 0; i < 5; i += 1) controller.recover({ correo: 'ana@example.com' }, request() as never);
      expect(() => controller.recover({ correo: 'ana@example.com' }, request() as never)).toThrow(ApiError);

      expect(account.recover).toHaveBeenCalledTimes(5);
    });

    it('otro correo no se ve afectado y la respuesta no distingue cuentas existentes', () => {
      const account = { recover: jest.fn().mockResolvedValue(undefined) };
      const controller = new AccountController(account as never, limiter);
      for (let i = 0; i < 5; i += 1) controller.recover({ correo: 'ana@example.com' }, request() as never);

      expect(() => controller.recover({ correo: 'beto@example.com' }, request() as never)).not.toThrow();
    });
  });

  it('sin limitador inyectado (módulos de prueba) los controladores siguen funcionando', async () => {
    const auth = { login: jest.fn().mockRejectedValue(wrongPassword()) };
    const controller = new AuthController(auth as never);

    for (let i = 0; i < 8; i += 1) {
      await expect(controller.login({ correo: 'ana@example.com', contrasena: 'x' }, request() as never, response)).rejects.toMatchObject({ status: 401 });
    }
  });
});
