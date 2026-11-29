import { Inject, Injectable } from '@nestjs/common';
import {
  CACHE_TTL_SECONDS,
  REDIS_COMMANDS,
  RedisCommands,
  generationKey,
  vehicleStatusKey,
} from '../../../shared/redis/redis.commands';

@Injectable()
export class FleetStatusCache {
  constructor(@Inject(REDIS_COMMANDS) private readonly redis: RedisCommands) {}

  async currentGeneration(tenantId: string): Promise<string> {
    return (await this.redis.get(generationKey(tenantId))) ?? '0';
  }

  async read<T>(tenantId: string, generation: string): Promise<T | null> {
    const raw = await this.redis.get(vehicleStatusKey(tenantId, generation));
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  /**
   * Binds the write to the generation captured at the start of the request.
   * Returns false when that generation is no longer current.
   */
  writeIfUnchanged(tenantId: string, generation: string, payload: unknown): Promise<boolean> {
    return this.redis.writeIfGeneration(
      generationKey(tenantId),
      vehicleStatusKey(tenantId, generation),
      generation,
      JSON.stringify(payload),
      CACHE_TTL_SECONDS,
    );
  }

  bumpGeneration(tenantId: string): Promise<number> {
    return this.redis.incr(generationKey(tenantId));
  }
}
