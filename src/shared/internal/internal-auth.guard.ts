import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

/**
 * Authenticates service-to-service calls. This is deliberately separate from
 * user JWTs: internal endpoints are not reachable with a dashboard token, and
 * public endpoints are not reachable with the service token.
 */
@Injectable()
export class InternalAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.INTERNAL_SERVICE_TOKEN;
    if (!expected) {
      // Fail closed. A missing secret is a deployment error, not an open door.
      throw new UnauthorizedException('Internal service token is not configured');
    }

    const request = context.switchToHttp().getRequest();
    const provided = request.headers['x-internal-token'];
    if (typeof provided !== 'string') {
      throw new UnauthorizedException('Missing internal service token');
    }

    const expectedBuffer = Buffer.from(expected);
    const providedBuffer = Buffer.from(provided);
    if (
      expectedBuffer.length !== providedBuffer.length ||
      !timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      throw new UnauthorizedException('Invalid internal service token');
    }

    return true;
  }
}
