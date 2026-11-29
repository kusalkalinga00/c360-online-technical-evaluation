import {
  RedisCommands,
  StreamEntry,
  compareStreamIds,
} from './redis.commands';

interface Entry {
  value: string;
  expiresAt: number | null;
}

/**
 * Single-threaded stand-in for the Redis scripts. Each method applies its
 * check and write before yielding, which is the property the generation
 * guard depends on.
 */
export class InMemoryRedis implements RedisCommands {
  private values = new Map<string, Entry>();
  private streams = new Map<string, StreamEntry[]>();
  private sequence = 0;
  private now = Date.now();

  advance(ms: number): void {
    this.now += ms;
  }

  async get(key: string): Promise<string | null> {
    return this.read(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.values.set(key, {
      value,
      expiresAt: ttlSeconds == null ? null : this.now + ttlSeconds * 1000,
    });
  }

  async writeIfGeneration(
    generationKey: string,
    cacheKey: string,
    expectedGeneration: string,
    payload: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const current = this.read(generationKey) ?? '0';
    if (current !== expectedGeneration) {
      return false;
    }
    await this.set(cacheKey, payload, ttlSeconds);
    return true;
  }

  async applyLatestChanged(
    appliedKey: string,
    versionKey: string,
    generationKey: string,
    version: number,
    appliedTtlSeconds: number,
  ): Promise<'duplicate' | 'stale' | 'applied'> {
    if (this.read(appliedKey) != null) {
      return 'duplicate';
    }
    await this.set(appliedKey, '1', appliedTtlSeconds);
    const current = Number(this.read(versionKey) ?? '0');
    if (version <= current) {
      return 'stale';
    }
    await this.set(versionKey, String(version));
    await this.incr(generationKey);
    return 'applied';
  }

  async setIfGreater(key: string, version: number): Promise<boolean> {
    const current = Number(this.read(key) ?? '0');
    if (!(version > current)) {
      return false;
    }
    await this.set(key, String(version));
    return true;
  }

  async incr(key: string): Promise<number> {
    const next = Number(this.read(key) ?? '0') + 1;
    await this.set(key, String(next));
    return next;
  }

  async xadd(stream: string, fields: Record<string, string>): Promise<string> {
    this.sequence += 1;
    const id = `${this.now}-${this.sequence}`;
    const entries = this.streams.get(stream) ?? [];
    entries.push({ id, fields: { ...fields } });
    this.streams.set(stream, entries);
    return id;
  }

  async xread(stream: string, lastId: string, _blockMs: number): Promise<StreamEntry[] | null> {
    const entries = (this.streams.get(stream) ?? []).filter(
      (entry) => compareStreamIds(entry.id, lastId) > 0,
    );
    return entries.length > 0 ? entries : null;
  }

  async firstStreamId(stream: string): Promise<string | null> {
    return this.streams.get(stream)?.[0]?.id ?? null;
  }

  async lastStreamId(stream: string): Promise<string | null> {
    const entries = this.streams.get(stream) ?? [];
    return entries[entries.length - 1]?.id ?? null;
  }

  async quit(): Promise<void> {
    return undefined;
  }

  private read(key: string): string | null {
    const entry = this.values.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt != null && entry.expiresAt <= this.now) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }
}
