import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { TelemetryClient } from '../../../shared/clients/telemetry.client';
import {
  APPLIED_EVENT_TTL_SECONDS,
  LATEST_CHANGED_STREAM,
  LatestChangedEvent,
  REDIS_BLOCKING,
  REDIS_COMMANDS,
  RedisCommands,
  STREAM_CURSOR_KEY,
  appliedEventKey,
  compareStreamIds,
  generationKey,
  vehicleVersionKey,
} from '../../../shared/redis/redis.commands';
import { AlertingService } from '../../../alerting/alerting.service';
import { FleetStatusCache } from './fleet-status-cache';

const RECONCILE_INTERVAL_MS = 30_000;
const READ_BLOCK_MS = 2_000;

@Injectable()
export class LatestChangedConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LatestChangedConsumer.name);
  private running = false;
  private reconciling = false;
  private loopPromise: Promise<void> | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: RedisCommands,
    @Inject(REDIS_BLOCKING) private readonly blocking: RedisCommands,
    private readonly telemetry: TelemetryClient,
    private readonly cache: FleetStatusCache,
    @Optional() private readonly alerting?: AlertingService,
  ) {}

  onModuleInit(): void {
    this.running = true;
    this.loopPromise = this.loop();
    this.reconcileTimer = setInterval(() => {
      void this.safeReconcile();
    }, RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
    }
    await this.blocking.quit();
    await this.loopPromise;
  }

  async apply(event: LatestChangedEvent): Promise<'duplicate' | 'stale' | 'applied'> {
    return this.redis.applyLatestChanged(
      appliedEventKey(event.eventId),
      vehicleVersionKey(event.tenantId, event.vehicleId),
      generationKey(event.tenantId),
      event.version,
      APPLIED_EVENT_TTL_SECONDS,
    );
  }

  /**
   * Resume from the last applied stream id. A missing cursor, or a cursor
   * older than every retained entry, means events were lost: rebuild
   * watermarks from Telemetry and abandon every cached generation.
   */
  async recover(): Promise<'resumed' | 'rebuilt'> {
    const cursor = await this.redis.get(STREAM_CURSOR_KEY);
    const first = await this.blocking.firstStreamId(LATEST_CHANGED_STREAM);
    const positionLost =
      cursor == null ||
      (cursor !== '0-0' && first == null) ||
      (cursor !== '0-0' && first != null && compareStreamIds(cursor, first) < 0);

    if (!positionLost) {
      return 'resumed';
    }

    // Capture the tail before the rebuild so events published while we read
    // Telemetry stay after the cursor and are still applied.
    const resumeFrom = (await this.blocking.lastStreamId(LATEST_CHANGED_STREAM)) ?? '0-0';
    await this.rebuildFromTelemetry();
    await this.redis.set(STREAM_CURSOR_KEY, resumeFrom);
    return 'rebuilt';
  }

  /**
   * Repairs a lost publish. The generation advances only when Telemetry's
   * projection version is ahead of the watermark Operations stored.
   */
  async reconcileMissedEvents(): Promise<number> {
    const tenants = await this.telemetry.getTenantIds();
    let bumps = 0;
    for (const tenantId of tenants) {
      const statuses = await this.telemetry.getLatestStatuses(tenantId);
      let advanced = false;
      for (const status of statuses) {
        if (status.version == null) {
          continue;
        }
        const moved = await this.redis.setIfGreater(
          vehicleVersionKey(tenantId, status.vehicleId),
          status.version,
        );
        if (moved) {
          advanced = true;
          await this.noteEpisode(tenantId, status.vehicleId, status.version, status.receivedAt);
        }
      }
      if (advanced) {
        await this.cache.bumpGeneration(tenantId);
        bumps += 1;
      }
    }
    return bumps;
  }

  async consumeAvailable(blockMs: number): Promise<number> {
    const cursor = (await this.redis.get(STREAM_CURSOR_KEY)) ?? '0-0';
    const entries = await this.blocking.xread(LATEST_CHANGED_STREAM, cursor, blockMs);
    if (!entries || entries.length === 0) {
      return 0;
    }
    for (const entry of entries) {
      const event = parseLatestChanged(entry.fields);
      if (!event) {
        this.logger.warn(`dropping malformed latest.changed ${entry.id}`);
      } else {
        const outcome = await this.apply(event);
        // A retried event is a duplicate. Noting it again is safe, and skipping
        // it would drop recovery if the process died after the Redis apply.
        if (outcome === 'applied' || outcome === 'duplicate') {
          await this.noteEpisode(event.tenantId, event.vehicleId, event.version, event.receivedAt);
        }
      }
      await this.redis.set(STREAM_CURSOR_KEY, entry.id);
    }
    return entries.length;
  }

  private async rebuildFromTelemetry(): Promise<void> {
    const tenants = await this.telemetry.getTenantIds();
    for (const tenantId of tenants) {
      const statuses = await this.telemetry.getLatestStatuses(tenantId);
      for (const status of statuses) {
        if (status.version == null) {
          continue;
        }
        await this.redis.setIfGreater(
          vehicleVersionKey(tenantId, status.vehicleId),
          status.version,
        );
        await this.noteEpisode(tenantId, status.vehicleId, status.version, status.receivedAt);
      }
      await this.cache.bumpGeneration(tenantId);
    }
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const mode = await this.recover();
        if (mode === 'rebuilt') {
          this.logger.log('Rebuilt dashboard cache watermarks from Telemetry after a stream gap');
        }
        await this.consumeAvailable(READ_BLOCK_MS);
      } catch (error) {
        if (!this.running) {
          break;
        }
        this.logger.warn(`latest.changed consumer: ${(error as Error).message}`);
        await sleep(1000);
      }
    }
  }

  private async noteEpisode(
    tenantId: string,
    vehicleId: string,
    version: number,
    receivedAt: string | null | undefined,
  ): Promise<void> {
    if (!this.alerting || !receivedAt) {
      return;
    }
    const parsed = new Date(receivedAt);
    if (Number.isNaN(parsed.getTime())) {
      return;
    }
    await this.alerting.noteConnectivity({ tenantId, vehicleId, version, receivedAt: parsed });
  }

  private async safeReconcile(): Promise<void> {
    if (this.reconciling) {
      return;
    }
    this.reconciling = true;
    try {
      await this.reconcileMissedEvents();
    } catch (error) {
      this.logger.warn(`latest.changed reconciliation: ${(error as Error).message}`);
    } finally {
      this.reconciling = false;
    }
  }
}

function parseLatestChanged(fields: Record<string, string>): LatestChangedEvent | null {
  const version = Number(fields.version);
  if (!fields.eventId || !fields.tenantId || !fields.vehicleId || !Number.isFinite(version)) {
    return null;
  }
  return {
    eventId: fields.eventId,
    tenantId: fields.tenantId,
    vehicleId: fields.vehicleId,
    version,
    recordedAt: fields.recordedAt ?? '',
    receivedAt: fields.receivedAt ?? '',
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
