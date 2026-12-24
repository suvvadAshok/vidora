import { Body, Controller, Delete, Get, Patch, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UpdateProfileRequestSchema } from '@vidora/contracts';
import { prisma } from '@vidora/database';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { AuthService, SESSION_COOKIE_NAME } from '../auth/auth.service';
import type { RequestWithContext } from '../common/request-id.middleware';
import { parseOrThrow } from '../common/zod.util';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/users')
export class UsersController {
  constructor(private readonly authService: AuthService) {}

  @Get('me')
  async getProfile(@Req() req: RequestWithContext) {
    return this.authService.getUserById(req.user!.id);
  }

  @Patch('me')
  async updateProfile(@Req() req: RequestWithContext, @Body() body: unknown) {
    const dto = parseOrThrow(UpdateProfileRequestSchema, body);
    const updated = await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.preferredLanguage !== undefined
          ? { preferredLanguage: dto.preferredLanguage }
          : {}),
      },
    });
    return this.authService.toUserProfile(updated);
  }

  @Get('me/export')
  async exportData(@Req() req: RequestWithContext) {
    const userId = req.user!.id;
    const [user, videos, notes, conversations] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, preferredLanguage: true, createdAt: true },
      }),
      prisma.video.findMany({
        where: { ownerId: userId },
        select: {
          id: true,
          canonicalUrl: true,
          title: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.learningNote.findMany({ where: { userId } }),
      prisma.conversation.findMany({
        where: { userId },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
      }),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      user,
      videos,
      learningNotes: notes,
      conversations,
    };
  }

  @Delete('me')
  async deleteAccount(@Req() req: RequestWithContext, @Res({ passthrough: true }) res: Response) {
    await prisma.user.delete({ where: { id: req.user!.id } });
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { deleted: true };
  }
}

