import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LatestStatus, LatestStatusSchema } from './schemas/latest-status.schema';
import { LatestStatusService } from './latest-status.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: LatestStatus.name, schema: LatestStatusSchema }]),
  ],
  providers: [LatestStatusService],
  exports: [LatestStatusService],
})
export class LatestStatusModule {}
