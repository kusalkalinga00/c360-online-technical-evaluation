import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { TelemetryEvent, TelemetryEventDocument } from './schemas/telemetry-event.schema';
import { IngestTelemetryDto } from './dto/ingest-telemetry.dto';
import { isNotFuture, isPlausibleCoordinate } from './ingestion.validators';
import { VehiclesService } from '../vehicles/vehicles.service';

@Injectable()
export class IngestionService {
  constructor(
    @InjectModel(TelemetryEvent.name) private telemetryModel: Model<TelemetryEventDocument>,
    private readonly vehiclesService: VehiclesService,
  ) {}

  async ingest(dto: IngestTelemetryDto, deviceKey?: string) {
    if (!deviceKey) {
      throw new UnauthorizedException('Missing device credentials');
    }

    const vehicle = await this.vehiclesService.findByDeviceKey(deviceKey);
    if (!vehicle) {
      throw new UnauthorizedException('Invalid device credentials');
    }

    // The key is bound to one vehicle. A device cannot write telemetry for a
    // different vehicle, and the tenant is derived from the vehicle record
    // rather than from anything the caller supplies.
    if (dto.vehicleId !== vehicle.vehicleId) {
      throw new ForbiddenException('Device is not authorized for this vehicle');
    }

    if (!isPlausibleCoordinate(dto.lat, dto.lng)) {
      throw new BadRequestException('Coordinates out of range');
    }
    if (!isNotFuture(dto.recordedAt)) {
      throw new BadRequestException('recordedAt cannot be in the future');
    }

    const event = await this.telemetryModel.create({
      tenantId: vehicle.tenantId,
      vehicleId: vehicle.vehicleId,
      recordedAt: new Date(dto.recordedAt),
      location: { lat: dto.lat, lng: dto.lng },
    });
    return event;
  }
}
