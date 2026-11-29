import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Minimal internal HTTP client. 404 is returned as null so callers can
 * distinguish "not found" from "service unavailable"; every other non-2xx
 * becomes a 503 at the API boundary.
 */
export class InternalHttpClient {
  constructor(
    private readonly baseUrl: string,
    private readonly serviceName: string,
  ) {}

  protected async request<T>(path: string, init?: RequestInit): Promise<T | null> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN ?? '',
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new ServiceUnavailableException(`${this.serviceName} is unavailable`);
    }

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        `${this.serviceName} returned ${response.status} for ${path}`,
      );
    }
    return (await response.json()) as T;
  }
}
