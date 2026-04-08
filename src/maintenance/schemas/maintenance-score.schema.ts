import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type MaintenanceScoreDocument = MaintenanceScore & Document;

@Schema({ timestamps: true })
export class MaintenanceScore {
  @Prop({ required: true, index: true })
  vehicleId: string;

  @Prop({ required: true })
  score: number;

  @Prop()
  computedAt: Date;
}

export const MaintenanceScoreSchema = SchemaFactory.createForClass(MaintenanceScore);
