import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { TelemetryEvent, TelemetryEventSchema } from './schemas/telemetry-event.schema';
import { LatestStatusModule } from '../services/telemetry/latest-status/latest-status.module';
import { IdentityClient } from '../shared/clients/identity.client';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: TelemetryEvent.name, schema: TelemetryEventSchema }]),
    LatestStatusModule,
  ],
  controllers: [IngestionController],
  providers: [IngestionService, IdentityClient],
  exports: [IngestionService],
})
export class IngestionModule {}
