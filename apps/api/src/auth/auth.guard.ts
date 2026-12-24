import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../common/errors';
import type { RequestWithContext } from '../common/request-id.middleware';
import { AuthService, SESSION_COOKIE_NAME } from './auth.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestWithContext>();
    const authHeader = req.header('authorization');
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const cookieToken =
      typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[SESSION_COOKIE_NAME]
        : null;

    const token = bearerToken || cookieToken;
    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Authentication is required.', HttpStatus.UNAUTHORIZED);
    }

    const payload = this.authService.verifyToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
    };
    return true;
  }
}

