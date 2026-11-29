import { Injectable } from '@nestjs/common';
import { InternalHttpClient } from './internal-http.client';
import { VehicleSummary } from '../contracts/types';

const identityServiceUrl = () => process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001';

@Injectable()
export class IdentityClient extends InternalHttpClient {
  constructor() {
    super(identityServiceUrl(), 'Identity & Fleet');
  }

  async getVehicles(tenantId: string): Promise<VehicleSummary[]> {
    return (await this.request<VehicleSummary[]>(`/internal/tenants/${tenantId}/vehicles`)) ?? [];
  }

  getVehicle(tenantId: string, vehicleId: string): Promise<VehicleSummary | null> {
    return this.request<VehicleSummary>(
      `/internal/tenants/${tenantId}/vehicles/${encodeURIComponent(vehicleId)}`,
    );
  }

  resolveDeviceKey(deviceKeyHash: string): Promise<VehicleSummary | null> {
    return this.request<VehicleSummary>(`/internal/device-keys/${deviceKeyHash}`);
  }
}
