export type TripSourcePlatform = 'ANDROID' | 'IOS';

export class TripPlatformConflictError extends Error {
  readonly status = 409;
  readonly code = 'trip_platform_conflict';

  constructor() {
    super('This journey belongs to a different authenticated platform.');
    this.name = 'TripPlatformConflictError';
  }
}

/**
 * A session may only write to journeys created by that same platform.
 * Historical rows without provenance retain the legacy Android default.
 */
export function assertTripPlatformMatchesSession(
  storedPlatform: unknown,
  authenticatedPlatform: TripSourcePlatform = 'ANDROID',
): void {
  const platform = String(storedPlatform ?? 'ANDROID').trim().toUpperCase();
  if (platform !== authenticatedPlatform) {
    throw new TripPlatformConflictError();
  }
}
