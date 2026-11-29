import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  LATEST_CHANGED_STREAM,
  LatestChangedEvent,
  REDIS_COMMANDS,
  RedisCommands,
} from '../../../shared/redis/redis.commands';

/**
 * Publishes after the telemetry commit. A failure here is logged and
 * swallowed: the Mongo write already succeeded, and Operations repairs a
 * missed notification by reconciliation and the cache TTL.
 */
@Injectable()
export class LatestChangedPublisher {
  private readonly logger = new Logger(LatestChangedPublisher.name);

  constructor(@Inject(REDIS_COMMANDS) private readonly redis: RedisCommands) {}

  async publish(event: LatestChangedEvent): Promise<void> {
    try {
      await this.redis.xadd(LATEST_CHANGED_STREAM, {
        eventId: event.eventId,
        tenantId: event.tenantId,
        vehicleId: event.vehicleId,
        version: String(event.version),
        recordedAt: event.recordedAt,
        receivedAt: event.receivedAt,
      });
    } catch (error) {
      this.logger.warn(
        `latest.changed was not published for ${event.tenantId}/${event.vehicleId}: ${(error as Error).message}`,
      );
    }
  }
}
