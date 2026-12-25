import { Module } from '@nestjs/common';
import { QueueService } from '../common/queue.service';
import { PrivateStorageService } from '../common/storage.service';
import { VideoMediaController, VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  controllers: [VideosController, VideoMediaController],
  providers: [VideosService, QueueService, PrivateStorageService],
  exports: [VideosService, QueueService],
})
export class VideosModule {}

