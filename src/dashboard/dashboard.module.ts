import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';

@Module({
  controllers: [DashboardController],
  providers: [DashboardService, IdentityClient, TelemetryClient],
})
export class DashboardModule {}
