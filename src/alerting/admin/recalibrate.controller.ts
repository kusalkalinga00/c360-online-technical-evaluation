import { Controller, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthenticatedUser } from '../../auth/types/authenticated-user';
import { AlertingService } from '../alerting.service';
import { VehiclesService } from '../../vehicles/vehicles.service';

@Controller('admin/vehicles')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class RecalibrateController {
  constructor(
    private readonly alertingService: AlertingService,
    private readonly vehiclesService: VehiclesService,
  ) {}

  @Post(':vehicleId/force-recalibrate')
  async forceRecalibrate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('vehicleId') vehicleId: string,
  ) {
    const vehicle = await this.vehiclesService.findByVehicleId(user.tenantId, vehicleId);
    if (!vehicle) {
      throw new NotFoundException('Vehicle not found');
    }

    const active = await this.alertingService.findActiveForVehicle(user.tenantId, vehicleId);
    await Promise.all(active.map((a) => this.alertingService.resolve(user.tenantId, a._id.toString())));
    return { vehicleId, recalibrated: true, clearedAlerts: active.length };
  }
}
