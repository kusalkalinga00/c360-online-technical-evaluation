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
import { IdentityClient } from '../shared/clients/identity.client';
import { hashDeviceKey } from '../shared/device-key';
import { LatestStatusService } from '../services/telemetry/latest-status/latest-status.service';
import { LatestChangedPublisher } from '../services/telemetry/latest-changed/latest-changed.publisher';

@Injectable()
export class IngestionService {
  constructor(
    @InjectModel(TelemetryEvent.name) private telemetryModel: Model<TelemetryEventDocument>,
    private readonly latestStatusService: LatestStatusService,
    private readonly identityClient: IdentityClient,
    private readonly latestChanged: LatestChangedPublisher,
  ) {}

  async ingest(dto: IngestTelemetryDto, deviceKey?: string) {
    if (!deviceKey) {
      throw new UnauthorizedException('Missing device credentials');
    }

    // Device credentials are owned by Identity & Fleet. Only the hash crosses
    // the service boundary; the plaintext key never leaves the device and this
    // service.
    const vehicle = await this.identityClient.resolveDeviceKey(hashDeviceKey(deviceKey));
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

    const recordedAt = new Date(dto.recordedAt);
    const event = await this.telemetryModel.create({
      tenantId: vehicle.tenantId,
      vehicleId: vehicle.vehicleId,
      recordedAt,
      location: { lat: dto.lat, lng: dto.lng },
    });

    const projection = await this.latestStatusService.record({
      tenantId: event.tenantId,
      vehicleId: event.vehicleId,
      recordedAt: event.recordedAt,
      receivedAt: event.receivedAt ?? new Date(),
      location: { lat: dto.lat, lng: dto.lng },
    });

    // After both commits. A missed publish is repaired by reconciliation;
    // it must not fail the device write or pretend the publish is atomic.
    await this.latestChanged.publish({
      eventId: String(event._id),
      tenantId: String(event.tenantId),
      vehicleId: event.vehicleId,
      version: projection.version,
      recordedAt: new Date(event.recordedAt).toISOString(),
      receivedAt: new Date(event.receivedAt ?? projection.receivedAt).toISOString(),
    });

    return event;
  }
}
