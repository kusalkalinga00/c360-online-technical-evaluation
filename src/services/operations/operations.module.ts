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
import { TelemetryClient } from '../../shared/clients/telemetry.client';
import { IoredisCommands } from '../../shared/redis/ioredis.commands';
import { RedisModule } from '../../shared/redis/redis.module';
import { REDIS_BLOCKING, redisUrl } from '../../shared/redis/redis.commands';
import { LatestChangedConsumer } from './cache/latest-changed.consumer';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRoot(process.env.MONGO_URI || 'mongodb://localhost:27017/vantra'),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    ScheduleModule.forRoot(),
    RedisModule,
    DashboardModule,
    AlertingModule,
    HealthModule,
  ],
  providers: [
    JwtStrategy,
    RolesGuard,
    TelemetryClient,
    LatestChangedConsumer,
    {
      provide: REDIS_BLOCKING,
      useFactory: () => new IoredisCommands(redisUrl(), { blocking: true }),
    },
  ],
})
export class OperationsModule {}
