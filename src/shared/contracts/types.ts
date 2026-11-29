export interface VehicleSummary {
  tenantId: string;
  vehicleId: string;
  fleetName: string;
  status: string;
}

export interface LatestStatusSummary {
  tenantId: string;
  vehicleId: string;
  recordedAt: string | null;
  receivedAt: string | null;
  location?: { lat: number; lng: number } | null;
  batteryLevel?: string | number | null;
  /** Projection high-watermark. Absent on documents written before the cache work. */
  version?: number;
}
