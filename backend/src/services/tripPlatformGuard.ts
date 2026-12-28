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

export class LiveTripAccessError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'LiveTripAccessError';
    this.status = status;
    this.code = code;
  }
}

/** Prevent a live trip UUID from being taken over by another user or platform. */
export function assertLiveTripWriterMatches(
  existing: { userId: string; platform: unknown } | undefined,
  userId: string,
  platform: TripSourcePlatform,
): void {
  if (!existing) return;
  if (existing.userId !== userId) {
    throw new LiveTripAccessError(404, 'live_trip_not_found', 'Live journey not found.');
  }
  if (String(existing.platform ?? 'ANDROID').trim().toUpperCase() !== platform) {
    throw new LiveTripAccessError(
      409,
      'trip_platform_conflict',
      'This live journey belongs to a different authenticated platform.',
    );
  }
}
