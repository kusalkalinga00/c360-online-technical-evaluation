import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AlertingController } from './alerting.controller';
import { AlertingService } from './alerting.service';
import { AlertIndexMigration } from './alert-index.migration';
import { Alert, AlertSchema } from './schemas/alert.schema';
import { OfflineEpisode, OfflineEpisodeSchema } from './schemas/offline-episode.schema';
import { RecalibrateController } from './admin/recalibrate.controller';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Alert.name, schema: AlertSchema },
      { name: OfflineEpisode.name, schema: OfflineEpisodeSchema },
    ]),
  ],
  controllers: [AlertingController, RecalibrateController],
  providers: [AlertingService, AlertIndexMigration, IdentityClient, TelemetryClient],
  exports: [AlertingService],
})
export class AlertingModule {}
