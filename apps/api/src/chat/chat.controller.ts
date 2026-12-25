import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ChatRequestSchema,
  LibraryChatRequestSchema,
  LibrarySearchQuerySchema,
} from '@vidora/contracts';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestWithContext } from '../common/request-id.middleware';
import { parseOrThrow } from '../common/zod.util';
import { ChatService } from './chat.service';

@ApiTags('Chat')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('videos/:id/chat')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async askQuestion(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseOrThrow(ChatRequestSchema, body);
    return this.chatService.askQuestion(req.user!.id, id, dto);
  }

  @Get('videos/:id/conversations')
  async listConversations(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.chatService.listConversationsForVideo(req.user!.id, id);
  }

  @Get('conversations/:id/messages')
  async getMessages(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.chatService.getConversationMessages(req.user!.id, id);
  }

  @Get('library/search')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async searchLibrary(@Req() req: RequestWithContext, @Query() query: unknown) {
    const parsed = parseOrThrow(LibrarySearchQuerySchema, query);
    return this.chatService.searchLibrary(req.user!.id, parsed);
  }

  @Post('library/chat')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async askLibrary(@Req() req: RequestWithContext, @Body() body: unknown) {
    const dto = parseOrThrow(LibraryChatRequestSchema, body);
    return this.chatService.askLibraryQuestion(req.user!.id, dto);
  }
}

