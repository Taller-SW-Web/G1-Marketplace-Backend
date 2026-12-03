import { Body, Controller, Get, Header, HttpCode, Optional, Post, Req, Res } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './login.dto';
import { CookieRequest, CookieResponse, G7SessionService } from './g7-session.service';
import { VerifyOtpDto } from './otp.dto';
import { ApiError } from '../http/api-error';
import { AttemptLimiter } from './attempt-limiter';

@Controller('api/v1/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Optional() private readonly sessions?: G7SessionService,
    @Optional() private readonly limiter?: AttemptLimiter,
  ) {}

  private real() {
    if (!this.sessions?.enabled()) throw new ApiError(503, 'AUTH_UNAVAILABLE', 'Acceso no disponible en este entorno.');
    return this.sessions;
  }
  private empty(body: unknown) {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
      throw new ApiError(400, 'INVALID_REQUEST', 'No se esperan datos en esta solicitud.');
    }
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(@Body() input: LoginDto, @Req() request: CookieRequest, @Res({ passthrough: true }) response: CookieResponse) {
    // A07: freno a la adivinación de contraseñas por cuenta; solo cuentan los intentos fallidos.
    this.limiter?.assertAllowed('login', input.correo);
    try {
      const result = this.sessions?.enabled()
        ? await this.sessions.login(input, request, response)
        : await this.auth.login(input);
      this.limiter?.reset('login', input.correo);
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.getStatus() === 401) this.limiter?.registerFailure('login', input.correo);
      throw error;
    }
  }

  @Get('session')
  @Header('Cache-Control', 'no-store, private')
  session(@Req() request: CookieRequest, @Res({ passthrough: true }) response: CookieResponse) { return this.real().session(request, response); }

  @Post('otp/solicitar') @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  requestOtp(@Body() body: unknown, @Req() request: CookieRequest, @Res({ passthrough: true }) response: CookieResponse) {
    this.empty(body);
    return this.real().otp(request, response);
  }

  @Post('otp/verificar') @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  async verifyOtp(@Body() body: VerifyOtpDto, @Req() request: CookieRequest, @Res({ passthrough: true }) response: CookieResponse) {
    // A07: el código de un solo uso se limita por DESAFÍO (la cookie g1_challenge), no por la cabecera Cookie
    // completa: variar cookies irrelevantes no debe dar un contador nuevo. Solo cuentan los códigos incorrectos.
    const sessions = this.real();
    const challenge = sessions.cookie(request, true);
    this.limiter?.assertAllowed('otp', challenge);
    try {
      const result = await sessions.otp(request, response, body.codigo);
      this.limiter?.reset('otp', challenge);
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.getStatus() === 401) this.limiter?.registerFailure('otp', challenge);
      throw error;
    }
  }

  @Post('refresh') @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  refresh(@Body() body: unknown, @Req() request: CookieRequest) { this.empty(body); return this.real().refresh(request); }

  @Post('logout') @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  logout(@Body() body: unknown, @Req() request: CookieRequest, @Res({ passthrough: true }) response: CookieResponse) {
    this.empty(body);
    return this.real().logout(request, response);
  }
}
