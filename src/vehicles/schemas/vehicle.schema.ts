import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes, Types } from 'mongoose';
import { Tenant } from '../../tenants/schemas/tenant.schema';

export type VehicleDocument = Vehicle & Document;

@Schema({ timestamps: true })
export class Vehicle {
  @Prop({ type: SchemaTypes.ObjectId, ref: Tenant.name, required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true, unique: true })
  vehicleId: string;

  @Prop({ required: true })
  fleetName: string;

  @Prop({ default: 'active' })
  status: string;

  // SHA-256 of the device credential. Hidden from queries by default so it
  // cannot leak through a dashboard response.
  @Prop({ required: true, unique: true, select: false })
  deviceKeyHash: string;
}

export const VehicleSchema = SchemaFactory.createForClass(Vehicle);

VehicleSchema.index({ tenantId: 1, vehicleId: 1 });
