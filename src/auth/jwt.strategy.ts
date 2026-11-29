import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticatedUser, UserRole } from './types/authenticated-user';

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
      // Tokens issued before tenant claims existed must not reach scoped
      // queries. In a production migration this would be a compatibility
      // window instead of an immediate rejection.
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
