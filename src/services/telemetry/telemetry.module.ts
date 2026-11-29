import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { IngestionModule } from '../../ingestion/ingestion.module';
import { CommonModule } from '../../common/common.module';
import { HealthModule } from '../../health/health.module';
import { LatestStatusModule } from './latest-status/latest-status.module';
import { TelemetryInternalController } from './internal/telemetry-internal.controller';
import { InternalAuthGuard } from '../../shared/internal/internal-auth.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(process.env.MONGO_URI || 'mongodb://localhost:27017/vantra'),
    IngestionModule,
    CommonModule,
    HealthModule,
    LatestStatusModule,
  ],
  controllers: [TelemetryInternalController],
  providers: [InternalAuthGuard],
})
export class TelemetryModule {}
