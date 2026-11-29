import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';
import { AuthRateLimiter } from './auth-rate-limiter';
import { JwtAuthGuard } from '../shared/auth/jwt-auth.guard';
import { RolesGuard } from '../shared/auth/roles.guard';
import { Roles } from '../shared/auth/roles.decorator';
import { CurrentUser } from '../shared/auth/current-user.decorator';
import { AuthenticatedUser } from '../shared/auth/authenticated-user';

@Controller('auth')
export class AuthController {
  private readonly rateLimiter = new AuthRateLimiter();

  constructor(private readonly authService: AuthService) {}

  /**
   * Provisioning is an administrative action. Registration used to be public,
   * which meant anyone could obtain a token that read the entire fleet. The
   * new user is always created in the authenticated admin's tenant; a tenant
   * identifier is never accepted from the client.
   */
  @Post('register')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  register(@Body() dto: RegisterDto, @CurrentUser() user: AuthenticatedUser) {
    return this.authService.register(
      dto.email,
      dto.password,
      user.tenantId,
      dto.role ?? 'dispatcher',
    );
  }

  @Post('login')
  login(@Body() dto: LoginDto) {
    this.rateLimiter.checkAndRecord(dto.email);
    return this.authService.login(dto.email, dto.password);
  }
}
