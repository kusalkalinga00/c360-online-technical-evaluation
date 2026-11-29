import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';
import { RedisModule } from '../shared/redis/redis.module';
import { FleetStatusCache } from '../services/operations/cache/fleet-status-cache';

@Module({
  imports: [RedisModule],
  controllers: [DashboardController],
  providers: [DashboardService, IdentityClient, TelemetryClient, FleetStatusCache],
  exports: [FleetStatusCache],
})
export class DashboardModule {}
