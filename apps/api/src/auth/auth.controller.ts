import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LoginRequestSchema, RegisterRequestSchema } from '@vidora/contracts';
import type { Response } from 'express';
import type { RequestWithContext } from '../common/request-id.middleware';
import { parseOrThrow } from '../common/zod.util';
import { AuthGuard } from './auth.guard';
import { AuthService, SESSION_COOKIE_NAME } from './auth.service';

@ApiTags('Auth')
@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setSessionCookie(res: Response, token: string): void {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });
  }

  @Post('register')
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const dto = parseOrThrow(RegisterRequestSchema, body);
    const result = await this.authService.register(dto);
    this.setSessionCookie(res, result.token);
    return result;
  }

  @Post('login')
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const dto = parseOrThrow(LoginRequestSchema, body);
    const result = await this.authService.login(dto);
    this.setSessionCookie(res, result.token);
    return result;
  }

  @Post('logout')
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  async me(@Req() req: RequestWithContext) {
    const user = await this.authService.getUserById(req.user!.id);
    return { user };
  }
}

