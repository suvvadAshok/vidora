import { HttpStatus, Injectable } from '@nestjs/common';
import { loadConfig } from '@vidora/config';
import type { LoginRequest, RegisterRequest, UserProfile } from '@vidora/contracts';
import { prisma } from '@vidora/database';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AppError } from '../common/errors';

export interface SessionPayload {
  sub: string;
  email: string;
  name: string;
}

export const SESSION_COOKIE_NAME = 'vidora_session';

@Injectable()
export class AuthService {
  private readonly config = loadConfig();

  private signToken(user: { id: string; email: string; name: string }): string {
    return jwt.sign(
      { sub: user.id, email: user.email, name: user.name } satisfies SessionPayload,
      this.config.AUTH_SECRET,
      { expiresIn: '7d' },
    );
  }

  verifyToken(token: string): SessionPayload {
    try {
      const decoded = jwt.verify(token, this.config.AUTH_SECRET) as SessionPayload;
      if (!decoded?.sub || !decoded?.email) {
        throw new Error('Malformed session');
      }
      return decoded;
    } catch {
      throw new AppError('UNAUTHORIZED', 'Invalid or expired session.', HttpStatus.UNAUTHORIZED);
    }
  }

  toUserProfile(user: {
    id: string;
    email: string;
    name: string;
    preferredLanguage: string;
    createdAt: Date;
  }): UserProfile {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      preferredLanguage: user.preferredLanguage,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async register(input: RegisterRequest): Promise<{ user: UserProfile; token: string }> {
    const email = input.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new AppError(
        'CONFLICT',
        'An account with this email already exists.',
        HttpStatus.CONFLICT,
      );
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name: input.name,
        preferredLanguage: input.preferredLanguage,
      },
    });

    return {
      user: this.toUserProfile(user),
      token: this.signToken(user),
    };
  }

  async login(input: LoginRequest): Promise<{ user: UserProfile; token: string }> {
    const email = input.email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new AppError('UNAUTHORIZED', 'Invalid email or password.', HttpStatus.UNAUTHORIZED);
    }

    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) {
      throw new AppError('UNAUTHORIZED', 'Invalid email or password.', HttpStatus.UNAUTHORIZED);
    }

    return {
      user: this.toUserProfile(user),
      token: this.signToken(user),
    };
  }

  async getUserById(id: string): Promise<UserProfile> {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new AppError('UNAUTHORIZED', 'User session is no longer valid.', HttpStatus.UNAUTHORIZED);
    }
    return this.toUserProfile(user);
  }
}

