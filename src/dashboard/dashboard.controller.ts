import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../shared/auth/jwt-auth.guard';
import { CurrentUser } from '../shared/auth/current-user.decorator';
import { AuthenticatedUser } from '../shared/auth/authenticated-user';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
@UseGuards(JwtAuthGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('fleet-overview')
  getFleetOverview(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getFleetOverview(user.tenantId);
  }

  @Get('vehicle-statuses')
  getVehicleStatuses(@CurrentUser() user: AuthenticatedUser) {
    return this.dashboardService.getVehicleStatuses(user.tenantId);
  }
}
