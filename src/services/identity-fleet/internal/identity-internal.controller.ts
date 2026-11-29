import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { InternalAuthGuard } from '../../../shared/internal/internal-auth.guard';
import { VehiclesService } from '../../../vehicles/vehicles.service';
import { VehicleSummary } from '../../../shared/contracts/types';

function toSummary(vehicle: {
  tenantId: { toString(): string };
  vehicleId: string;
  fleetName: string;
  status: string;
}): VehicleSummary {
  return {
    tenantId: vehicle.tenantId.toString(),
    vehicleId: vehicle.vehicleId,
    fleetName: vehicle.fleetName,
    status: vehicle.status,
  };
}

@Controller('internal')
@UseGuards(InternalAuthGuard)
export class IdentityInternalController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get('tenants/:tenantId/vehicles')
  async vehicles(@Param('tenantId') tenantId: string): Promise<VehicleSummary[]> {
    const vehicles = await this.vehiclesService.findAll(tenantId);
    return vehicles.map(toSummary);
  }

  @Get('tenants/:tenantId/vehicles/:vehicleId')
  async vehicle(
    @Param('tenantId') tenantId: string,
    @Param('vehicleId') vehicleId: string,
  ): Promise<VehicleSummary> {
    const vehicle = await this.vehiclesService.findByVehicleId(tenantId, vehicleId);
    if (!vehicle) {
      throw new NotFoundException('Vehicle not found');
    }
    return toSummary(vehicle);
  }

  @Get('device-keys/:hash')
  async resolveDeviceKey(@Param('hash') hash: string): Promise<VehicleSummary> {
    const vehicle = await this.vehiclesService.findByDeviceKeyHash(hash);
    if (!vehicle) {
      throw new NotFoundException('Device key not found');
    }
    return toSummary(vehicle);
  }
}
