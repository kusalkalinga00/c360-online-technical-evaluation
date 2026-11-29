import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { InternalAuthGuard } from '../../../shared/internal/internal-auth.guard';
import { LatestStatusService } from '../latest-status/latest-status.service';

@Controller('internal')
@UseGuards(InternalAuthGuard)
export class TelemetryInternalController {
  constructor(private readonly latestStatusService: LatestStatusService) {}

  @Get('tenants')
  tenants() {
    return this.latestStatusService.tenantIds();
  }

  @Get('tenants/:tenantId/latest-statuses')
  latestStatuses(@Param('tenantId') tenantId: string) {
    return this.latestStatusService.findForTenant(tenantId);
  }
}
