import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { ScheduleModule } from '@nestjs/schedule';
import { DashboardModule } from '../../dashboard/dashboard.module';
import { AlertingModule } from '../../alerting/alerting.module';
import { HealthModule } from '../../health/health.module';
import { JwtStrategy } from '../../shared/auth/jwt.strategy';
import { RolesGuard } from '../../shared/auth/roles.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(process.env.MONGO_URI || 'mongodb://localhost:27017/vantra'),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    ScheduleModule.forRoot(),
    DashboardModule,
    AlertingModule,
    HealthModule,
  ],
  providers: [JwtStrategy, RolesGuard],
})
export class OperationsModule {}
