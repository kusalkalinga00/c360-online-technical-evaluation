import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes, Types } from 'mongoose';
import { Tenant } from '../../tenants/schemas/tenant.schema';

export type UserDocument = User & Document;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true })
  passwordHash: string;

  // A user belongs to exactly one tenant in this slice. Multi-tenant
  // membership is deliberately left to the 20-day migration.
  @Prop({ type: SchemaTypes.ObjectId, ref: Tenant.name, required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true, enum: ['admin', 'dispatcher'], default: 'dispatcher' })
  role: string;
}

export const UserSchema = SchemaFactory.createForClass(User);
