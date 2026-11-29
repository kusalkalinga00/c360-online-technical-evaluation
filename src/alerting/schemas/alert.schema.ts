import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes, Types } from 'mongoose';
import { Tenant } from '../../tenants/schemas/tenant.schema';

export type AlertDocument = Alert & Document;

@Schema({ timestamps: true })
export class Alert {
  @Prop({ type: SchemaTypes.ObjectId, ref: Tenant.name, required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true, index: true })
  vehicleId: string;

  @Prop({ required: true })
  type: string;

  @Prop({ required: true })
  message: string;

  @Prop({ type: Date, default: null })
  resolvedAt: Date | null;
}

export const AlertSchema = SchemaFactory.createForClass(Alert);

AlertSchema.index({ tenantId: 1, vehicleId: 1, type: 1 });
