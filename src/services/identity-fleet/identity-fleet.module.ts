import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { TenantsModule } from '../../tenants/tenants.module';
import { AuthModule } from '../../auth/auth.module';
import { VehiclesModule } from '../../vehicles/vehicles.module';
import { HealthModule } from '../../health/health.module';
import { IdentityInternalController } from './internal/identity-internal.controller';
import { InternalAuthGuard } from '../../shared/internal/internal-auth.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(process.env.MONGO_URI || 'mongodb://localhost:27017/vantra'),
    TenantsModule,
    AuthModule,
    VehiclesModule,
    HealthModule,
  ],
  controllers: [IdentityInternalController],
  providers: [InternalAuthGuard],
})
export class IdentityFleetModule {}
