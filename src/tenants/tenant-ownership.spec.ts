import { UserSchema } from '../auth/schemas/user.schema';
import { VehicleSchema } from '../vehicles/schemas/vehicle.schema';
import { TelemetryEventSchema } from '../ingestion/schemas/telemetry-event.schema';
import { AlertSchema } from '../alerting/schemas/alert.schema';
import { LatestStatusSchema } from '../services/telemetry/latest-status/schemas/latest-status.schema';

/**
 * Regression guard: tenantId must be a real ObjectId path, not Mixed.
 * A Mixed path silently stops Mongoose from casting the tenant string from
 * the JWT, so every scoped query matches nothing instead of failing loudly.
 */
describe('tenant ownership schema definitions', () => {
  const schemas: Array<[string, any]> = [
    ['User', UserSchema],
    ['Vehicle', VehicleSchema],
    ['TelemetryEvent', TelemetryEventSchema],
    ['Alert', AlertSchema],
    ['LatestStatus', LatestStatusSchema],
  ];

  it.each(schemas)('%s defines tenantId as an ObjectId path', (_name, schema) => {
    expect(schema.path('tenantId')?.instance).toBe('ObjectId');
  });

  it('does not expose the device key hash by default', () => {
    expect((VehicleSchema.path('deviceKeyHash') as any)?.options.select).toBe(false);
  });
});
