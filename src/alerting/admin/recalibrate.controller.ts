import { Controller, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/jwt-auth.guard';
import { RolesGuard } from '../../shared/auth/roles.guard';
import { Roles } from '../../shared/auth/roles.decorator';
import { CurrentUser } from '../../shared/auth/current-user.decorator';
import { AuthenticatedUser } from '../../shared/auth/authenticated-user';
import { AlertingService } from '../alerting.service';
import { IdentityClient } from '../../shared/clients/identity.client';

@Controller('admin/vehicles')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class RecalibrateController {
  constructor(
    private readonly alertingService: AlertingService,
    private readonly identityClient: IdentityClient,
  ) {}

  @Post(':vehicleId/force-recalibrate')
  async forceRecalibrate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('vehicleId') vehicleId: string,
  ) {
    const vehicle = await this.identityClient.getVehicle(user.tenantId, vehicleId);
    if (!vehicle) {
      throw new NotFoundException('Vehicle not found');
    }

    const active = await this.alertingService.findActiveForVehicle(user.tenantId, vehicleId);
    await Promise.all(active.map((a) => this.alertingService.resolve(user.tenantId, a._id.toString())));
    return { vehicleId, recalibrated: true, clearedAlerts: active.length };
  }
}
