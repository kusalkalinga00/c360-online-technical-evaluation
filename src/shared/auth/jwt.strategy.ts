import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedUser, UserRole } from './authenticated-user';

/**
 * Shared by every service that accepts user tokens. The signing service is
 * Identity & Fleet; the others only verify with the same JWT_SECRET.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'change-me',
    });
  }

  async validate(payload: {
    sub: string;
    email: string;
    tenantId?: string;
    role?: UserRole;
  }): Promise<AuthenticatedUser> {
    if (!payload.tenantId || !payload.role) {
      throw new UnauthorizedException('Token is missing tenant claims');
    }

    return {
      userId: payload.sub,
      email: payload.email,
      tenantId: payload.tenantId,
      role: payload.role,
    };
  }
}
