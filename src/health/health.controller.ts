import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Controller('health')
export class HealthController {
    constructor(@InjectConnection() private readonly connection: Connection) { }

    @Get()
    check() {
        const mongoReady = this.connection.readyState === 1;

        if (!mongoReady) {
            throw new ServiceUnavailableException({
                status: 'degraded',
                mongo: this.connection.readyState,
            });
        }

        return { status: 'ok', mongo: 'up' };
    }
}