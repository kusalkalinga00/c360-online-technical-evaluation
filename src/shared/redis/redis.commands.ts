export const REDIS_COMMANDS = Symbol('REDIS_COMMANDS');
export const REDIS_BLOCKING = Symbol('REDIS_BLOCKING');

export const LATEST_CHANGED_STREAM = 'telemetry:latest.changed';
export const STREAM_CURSOR_KEY = 'ops:stream:last-id';
export const STREAM_MAXLEN = 100_000;
export const CACHE_TTL_SECONDS = 45;
export const APPLIED_EVENT_TTL_SECONDS = 24 * 60 * 60;

export function redisUrl(): string {
  return process.env.REDIS_URL || 'redis://localhost:6379';
}

export function generationKey(tenantId: string): string {
  return `ops:${tenantId}:generation`;
}

export function vehicleStatusKey(tenantId: string, generation: string): string {
  return `ops:${tenantId}:vehicle-statuses:${generation}`;
}

export function vehicleVersionKey(tenantId: string, vehicleId: string): string {
  return `ops:${tenantId}:version:${vehicleId}`;
}

export function appliedEventKey(eventId: string): string {
  return `ops:applied:${eventId}`;
}

/** Redis stream IDs sort by millisecond, then by sequence within that millisecond. */
export function compareStreamIds(left: string, right: string): number {
  const [leftMs, leftSeq] = left.split('-').map(Number);
  const [rightMs, rightSeq] = right.split('-').map(Number);
  if (leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  return leftSeq - rightSeq;
}

export interface LatestChangedEvent {
  eventId: string;
  tenantId: string;
  vehicleId: string;
  version: number;
  recordedAt: string;
  receivedAt: string;
}

export interface StreamEntry {
  id: string;
  fields: Record<string, string>;
}

/**
 * The commands the cache and the stream consumer share. Production uses
 * ioredis; tests use an in-memory implementation with the same atomic
 * results, so the stale-write proof does not depend on a live Redis.
 */
export interface RedisCommands {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /**
   * Stores the dashboard payload only when the tenant generation is still the
   * one the request observed. A generation that moved during the read makes
   * this a no-op, so the stale payload cannot land on the live key.
   */
  writeIfGeneration(
    generationKey: string,
    cacheKey: string,
    expectedGeneration: string,
    payload: string,
    ttlSeconds: number,
  ): Promise<boolean>;
  /**
   * Idempotent application of one latest.changed event. Duplicate event IDs
   * and versions at or below the stored high-watermark do not advance the
   * tenant generation.
   */
  applyLatestChanged(
    appliedKey: string,
    versionKey: string,
    generationKey: string,
    version: number,
    appliedTtlSeconds: number,
  ): Promise<'duplicate' | 'stale' | 'applied'>;
  /** Returns true when the stored watermark moved forward. */
  setIfGreater(key: string, version: number): Promise<boolean>;
  incr(key: string): Promise<number>;
  xadd(stream: string, fields: Record<string, string>): Promise<string>;
  xread(stream: string, lastId: string, blockMs: number): Promise<StreamEntry[] | null>;
  firstStreamId(stream: string): Promise<string | null>;
  lastStreamId(stream: string): Promise<string | null>;
  quit(): Promise<void>;
}
