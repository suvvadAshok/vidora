import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { GenerateAudioRequestSchema } from '@vidora/contracts';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestWithContext } from '../common/request-id.middleware';
import { parseOrThrow } from '../common/zod.util';
import { AudioService } from './audio.service';

@ApiTags('Audio')
@Controller('api')
export class AudioController {
  constructor(private readonly audioService: AudioService) {}

  @Post('videos/:id/audio')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async generateAudio(
    @Req() req: RequestWithContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const dto = parseOrThrow(GenerateAudioRequestSchema, body);
    return this.audioService.generateOrReuseAudio(req.user!.id, id, dto);
  }

  @Get('audio/:id/stream')
  async streamAudio(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.audioService.streamAudioAsset(id, token);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  }
}

