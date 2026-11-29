import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthenticatedUser } from '../auth/types/authenticated-user';
import { VehiclesService } from './vehicles.service';

@Controller('vehicles')
@UseGuards(JwtAuthGuard)
export class VehiclesController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.vehiclesService.findAll(user.tenantId);
  }

  @Get(':vehicleId')
  async findOne(@CurrentUser() user: AuthenticatedUser, @Param('vehicleId') vehicleId: string) {
    const vehicle = await this.vehiclesService.findByVehicleId(user.tenantId, vehicleId);
    if (!vehicle) {
      // 404 rather than 403: do not confirm that another tenant's vehicle
      // exists.
      throw new NotFoundException('Vehicle not found');
    }
    return vehicle;
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('admin')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body('vehicleId') vehicleId: string,
    @Body('fleetName') fleetName: string,
  ) {
    return this.vehiclesService.create(user.tenantId, vehicleId, fleetName);
  }
}
