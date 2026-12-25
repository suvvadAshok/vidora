import fs from 'node:fs';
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
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  CreateNoteRequestSchema,
  PaginationQuerySchema,
  SubmitManualSourceRequestSchema,
  SubmitVideoRequestSchema,
  ToggleFavoriteRequestSchema,
} from '@vidora/contracts';
import type { Request, Response } from 'express';
import { memoryStorage } from 'multer';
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

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 500 * 1024 * 1024 },
    }),
  )
  async uploadMedia(
    @Req() req: RequestWithContext,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: Record<string, string | undefined>,
  ) {
    return this.videosService.submitUploadedMedia(req.user!.id, file, {
      title: body?.title,
      sourceUrl: body?.sourceUrl,
      language: body?.language,
    });
  }

  @Post('manual')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async submitManual(@Req() req: RequestWithContext, @Body() body: unknown) {
    const dto = parseOrThrow(SubmitManualSourceRequestSchema, body);
    return this.videosService.submitManualSource(req.user!.id, dto);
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

/**
 * Signed-token media streaming endpoint for uploaded video/audio playback.
 * Supports HTTP Range requests (206 Partial Content) so HTML5 players can seek smoothly.
 */
@ApiTags('Videos')
@Controller('api/videos')
export class VideoMediaController {
  constructor(private readonly videosService: VideosService) {}

  @Get(':id/media')
  async streamMedia(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { fullPath, size, contentType } = await this.videosService.resolveMediaStream(id, token);
    const rangeHeader = req.headers.range;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
        return;
      }

      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(size - 1, Number.parseInt(match[2], 10)) : size - 1;

      if (start >= size || start > end || start < 0) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(fullPath, { start, end }).pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(size));
    fs.createReadStream(fullPath).pipe(res);
  }
}
