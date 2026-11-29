import { Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { IoredisCommands } from './ioredis.commands';
import { REDIS_COMMANDS, RedisCommands, redisUrl } from './redis.commands';

@Injectable()
class RedisLifecycle implements OnModuleDestroy {
  constructor(@Inject(REDIS_COMMANDS) private readonly redis: RedisCommands) {}

  onModuleDestroy(): Promise<void> {
    return this.redis.quit();
  }
}

@Module({
  providers: [
    {
      provide: REDIS_COMMANDS,
      useFactory: () => new IoredisCommands(redisUrl(), { blocking: false }),
    },
    RedisLifecycle,
  ],
  exports: [REDIS_COMMANDS],
})
export class RedisModule {}
