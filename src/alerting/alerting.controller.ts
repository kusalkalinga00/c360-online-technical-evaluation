import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../shared/auth/jwt-auth.guard';
import { CurrentUser } from '../shared/auth/current-user.decorator';
import { AuthenticatedUser } from '../shared/auth/authenticated-user';
import { AlertingService } from './alerting.service';

@Controller('alerts')
@UseGuards(JwtAuthGuard)
export class AlertingController {
  constructor(private readonly alertingService: AlertingService) {}

  @Get(':vehicleId')
  findActive(@CurrentUser() user: AuthenticatedUser, @Param('vehicleId') vehicleId: string) {
    // Scoped by tenant, so another tenant's vehicle simply returns no alerts.
    return this.alertingService.findActiveForVehicle(user.tenantId, vehicleId);
  }
}
