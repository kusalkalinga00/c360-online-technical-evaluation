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

  /** Projection version the sweep evaluated. Older versions cannot open a later episode. */
  @Prop({ type: Number, required: false })
  evaluatedVersion?: number;

  @Prop({ type: Date, required: false })
  evaluatedReceivedAt?: Date;
}

export const AlertSchema = SchemaFactory.createForClass(Alert);

AlertSchema.index({ tenantId: 1, vehicleId: 1, resolvedAt: 1 });

// One unresolved alert per vehicle and type. A second insert loses the race
// with a duplicate-key error instead of creating two active episodes.
AlertSchema.index(
  { tenantId: 1, vehicleId: 1, type: 1 },
  { unique: true, partialFilterExpression: { resolvedAt: null } },
);
