import { Logger } from '@nestjs/common';
import Redis from 'ioredis';
import {
  RedisCommands,
  STREAM_MAXLEN,
  StreamEntry,
} from './redis.commands';

const WRITE_IF_GENERATION = `
local current = redis.call('GET', KEYS[1])
if current == false then current = '0' end
if current ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return 1
`;

const APPLY_LATEST_CHANGED = `
if redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[2]) == false then
  return 'duplicate'
end
local current = tonumber(redis.call('GET', KEYS[2]) or '0')
local version = tonumber(ARGV[1])
if version <= current then
  return 'stale'
end
redis.call('SET', KEYS[2], ARGV[1])
redis.call('INCR', KEYS[3])
return 'applied'
`;

const SET_IF_GREATER = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local version = tonumber(ARGV[1])
if version > current then
  redis.call('SET', KEYS[1], ARGV[1])
  return 1
end
return 0
`;

/**
 * Fail-fast command connection for dashboard reads, plus a second connection
 * whose blocking XREAD is allowed to wait. Sharing one connection would stall
 * cache reads behind the stream poll.
 */
export class IoredisCommands implements RedisCommands {
  private readonly logger = new Logger(IoredisCommands.name);
  private readonly client: Redis;
  private readonly startup: Promise<void>;

  constructor(url: string, options: { blocking: boolean }) {
    this.client = new Redis(url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
      // Blocking reads must be allowed to outlive XREAD BLOCK. A disconnected
      // server still fails the command because the offline queue is disabled.
      commandTimeout: options.blocking ? 10_000 : 1000,
      lazyConnect: true,
      connectionName: options.blocking ? 'vantra-stream' : 'vantra-cache',
      retryStrategy: (times) => Math.min(times * 200, 2000),
    });
    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis: ${error.message}`);
    });
    // Connect during construction so the first command is not rejected while
    // the socket is still opening. A refused connection resolves this promise
    // and later commands fail fast until ioredis reconnects.
    this.startup = this.client.connect().then(
      () => undefined,
      () => undefined,
    );
  }

  async get(key: string): Promise<string | null> {
    const client = await this.ready();
    return client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const client = await this.ready();
    if (ttlSeconds == null) {
      await client.set(key, value);
      return;
    }
    await client.set(key, value, 'EX', ttlSeconds);
  }

  async writeIfGeneration(
    generationKey: string,
    cacheKey: string,
    expectedGeneration: string,
    payload: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const client = await this.ready();
    const result = await client.eval(
      WRITE_IF_GENERATION,
      2,
      generationKey,
      cacheKey,
      expectedGeneration,
      payload,
      String(ttlSeconds),
    );
    return result === 1;
  }

  async applyLatestChanged(
    appliedKey: string,
    versionKey: string,
    generationKey: string,
    version: number,
    appliedTtlSeconds: number,
  ): Promise<'duplicate' | 'stale' | 'applied'> {
    const client = await this.ready();
    const result = await client.eval(
      APPLY_LATEST_CHANGED,
      3,
      appliedKey,
      versionKey,
      generationKey,
      String(version),
      String(appliedTtlSeconds),
    );
    if (result === 'duplicate' || result === 'stale' || result === 'applied') {
      return result;
    }
    throw new Error(`unexpected apply result: ${String(result)}`);
  }

  async setIfGreater(key: string, version: number): Promise<boolean> {
    const client = await this.ready();
    const result = await client.eval(SET_IF_GREATER, 1, key, String(version));
    return result === 1;
  }

  async incr(key: string): Promise<number> {
    const client = await this.ready();
    return client.incr(key);
  }

  async xadd(stream: string, fields: Record<string, string>): Promise<string> {
    const client = await this.ready();
    const args: string[] = [];
    for (const [field, value] of Object.entries(fields)) {
      args.push(field, value);
    }
    const id = await client.xadd(
      stream,
      'MAXLEN',
      '~',
      String(STREAM_MAXLEN),
      '*',
      ...args,
    );
    if (id == null) {
      throw new Error('XADD did not return a stream id');
    }
    return id;
  }

  async xread(stream: string, lastId: string, blockMs: number): Promise<StreamEntry[] | null> {
    const client = await this.ready();
    const result =
      blockMs > 0
        ? await client.xread('BLOCK', blockMs, 'STREAMS', stream, lastId)
        : await client.xread('STREAMS', stream, lastId);
    if (!result || result.length === 0) {
      return null;
    }
    const [, entries] = result[0];
    return entries.map(([id, flat]) => ({ id, fields: pairsToRecord(flat) }));
  }

  async firstStreamId(stream: string): Promise<string | null> {
    const client = await this.ready();
    const rows = await client.xrange(stream, '-', '+', 'COUNT', 1);
    return rows[0]?.[0] ?? null;
  }

  async lastStreamId(stream: string): Promise<string | null> {
    const client = await this.ready();
    const rows = await client.xrevrange(stream, '+', '-', 'COUNT', 1);
    return rows[0]?.[0] ?? null;
  }

  private async ready(): Promise<Redis> {
    await this.startup;
    if (this.client.status !== 'ready') {
      throw new Error(`Redis is ${this.client.status}`);
    }
    return this.client;
  }

  async quit(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

function pairsToRecord(flat: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (let i = 0; i < flat.length; i += 2) {
    fields[flat[i]] = flat[i + 1];
  }
  return fields;
}
