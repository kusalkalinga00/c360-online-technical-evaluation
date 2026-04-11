import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MaintenanceScore, MaintenanceScoreSchema } from './schemas/maintenance-score.schema';
import { TelemetryEvent, TelemetryEventSchema } from '../ingestion/schemas/telemetry-event.schema';
import { MaintenanceScoreService } from './maintenance-score.service';

// NOT wired into AppModule yet - see NOTES.md in this branch. Pausing this
// until we've done a real pass on data quality across the fleet.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MaintenanceScore.name, schema: MaintenanceScoreSchema },
      { name: TelemetryEvent.name, schema: TelemetryEventSchema },
    ]),
  ],
  providers: [MaintenanceScoreService],
  exports: [MaintenanceScoreService],
})
export class MaintenanceModule {}
