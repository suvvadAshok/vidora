import { Module } from '@nestjs/common';
import { PrivateStorageService } from '../common/storage.service';
import { AudioController } from './audio.controller';
import { AudioService } from './audio.service';

@Module({
  controllers: [AudioController],
  providers: [AudioService, PrivateStorageService],
})
export class AudioModule {}

