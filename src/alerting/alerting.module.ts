import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AlertingController } from './alerting.controller';
import { AlertingService } from './alerting.service';
import { Alert, AlertSchema } from './schemas/alert.schema';
import { RecalibrateController } from './admin/recalibrate.controller';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';

@Module({
  imports: [MongooseModule.forFeature([{ name: Alert.name, schema: AlertSchema }])],
  controllers: [AlertingController, RecalibrateController],
  providers: [AlertingService, IdentityClient, TelemetryClient],
  exports: [AlertingService],
})
export class AlertingModule {}
