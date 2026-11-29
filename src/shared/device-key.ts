import { createHash, randomBytes } from 'crypto';

/**
 * Device keys are bearer credentials scoped to a single tenant and vehicle.
 * Only the SHA-256 hash is stored; the plaintext key is shown once when the
 * vehicle is created.
 */
export function generateDeviceKey(): string {
  return randomBytes(24).toString('base64url');
}

export function hashDeviceKey(deviceKey: string): string {
  return createHash('sha256').update(deviceKey).digest('hex');
}
