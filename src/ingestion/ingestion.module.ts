import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { TelemetryEvent, TelemetryEventSchema } from './schemas/telemetry-event.schema';
import { LatestStatusModule } from '../services/telemetry/latest-status/latest-status.module';
import { LatestChangedPublisher } from '../services/telemetry/latest-changed/latest-changed.publisher';
import { IdentityClient } from '../shared/clients/identity.client';
import { RedisModule } from '../shared/redis/redis.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: TelemetryEvent.name, schema: TelemetryEventSchema }]),
    LatestStatusModule,
    RedisModule,
  ],
  controllers: [IngestionController],
  providers: [IngestionService, IdentityClient, LatestChangedPublisher],
  exports: [IngestionService],
})
export class IngestionModule {}
