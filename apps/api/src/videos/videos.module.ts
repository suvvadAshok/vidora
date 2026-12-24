import { Module } from '@nestjs/common';
import { QueueService } from '../common/queue.service';
import { PrivateStorageService } from '../common/storage.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  controllers: [VideosController],
  providers: [VideosService, QueueService, PrivateStorageService],
  exports: [VideosService, QueueService],
})
export class VideosModule {}

