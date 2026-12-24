import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  CreateNoteRequestSchema,
  PaginationQuerySchema,
  SubmitVideoRequestSchema,
  ToggleFavoriteRequestSchema,
} from '@vidora/contracts';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestWithContext } from '../common/request-id.middleware';
import { parseOrThrow } from '../common/zod.util';
import { VideosService } from './videos.service';

@ApiTags('Videos')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async submitVideo(@Req() req: RequestWithContext, @Body() body: unknown) {
    const dto = parseOrThrow(SubmitVideoRequestSchema, body);
    return this.videosService.submitVideo(req.user!.id, dto);
  }

  @Get()
  async listVideos(@Req() req: RequestWithContext, @Query() query: unknown) {
    const parsed = parseOrThrow(PaginationQuerySchema, query);
    return this.videosService.listVideos(req.user!.id, parsed);
  }

  @Get(':id')
  async getVideo(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.getVideo(req.user!.id, id);
  }

  @Get(':id/status')
  async getStatus(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.getVideoStatus(req.user!.id, id);
  }

  @Post(':id/retry')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async retryVideo(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.retryVideo(req.user!.id, id);
  }

  @Patch(':id/favorite')
  async toggleFavorite(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseOrThrow(ToggleFavoriteRequestSchema, body);
    return this.videosService.toggleFavorite(req.user!.id, id, dto.isFavorite);
  }

  @Delete(':id')
  async deleteVideo(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.deleteVideo(req.user!.id, id);
  }

  @Get(':id/summary')
  async getSummary(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.getSummary(req.user!.id, id);
  }

  @Post(':id/summary/regenerate')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async regenerateSummary(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.videosService.regenerateSummary(req.user!.id, id);
  }

  @Get(':id/transcript')
  async getTranscript(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const parsed = parseOrThrow(PaginationQuerySchema, query);
    return this.videosService.getTranscript(
      req.user!.id,
      id,
      parsed.page,
      parsed.pageSize,
      parsed.search,
    );
  }

  @Get(':id/notes')
  async listNotes(@Req() req: RequestWithContext, @Param('id', ParseUUIDPipe) id: string) {
    return { items: await this.videosService.listNotes(req.user!.id, id) };
  }

  @Post(':id/notes')
  async createNote(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseOrThrow(CreateNoteRequestSchema, body);
    return this.videosService.createNote(req.user!.id, id, dto);
  }

  @Delete(':id/notes/:noteId')
  async deleteNote(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noteId', ParseUUIDPipe) noteId: string,
  ) {
    return this.videosService.deleteNote(req.user!.id, id, noteId);
  }
}

