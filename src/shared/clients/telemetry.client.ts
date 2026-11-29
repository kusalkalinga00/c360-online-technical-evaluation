import { Injectable } from '@nestjs/common';
import { InternalHttpClient } from './internal-http.client';
import { LatestStatusSummary } from '../contracts/types';

const telemetryServiceUrl = () => process.env.TELEMETRY_SERVICE_URL || 'http://localhost:3002';

@Injectable()
export class TelemetryClient extends InternalHttpClient {
  constructor() {
    super(telemetryServiceUrl(), 'Telemetry');
  }

  async getTenantIds(): Promise<string[]> {
    return (await this.request<string[]>('/internal/tenants')) ?? [];
  }

  async getLatestStatuses(tenantId: string): Promise<LatestStatusSummary[]> {
    return (
      (await this.request<LatestStatusSummary[]>(
        `/internal/tenants/${encodeURIComponent(tenantId)}/latest-statuses`,
      )) ?? []
    );
  }
}
