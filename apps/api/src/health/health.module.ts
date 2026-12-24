import { Module } from '@nestjs/common';
import { VideosModule } from '../videos/videos.module';
import { HealthController } from './health.controller';

@Module({
  imports: [VideosModule],
  controllers: [HealthController],
})
export class HealthModule {}

