# CrediSafe API Contract — v2.7

Base URL: `https://credisafeandroid.onrender.com/v1/`. All protected calls use `Authorization: Bearer <JWT>`.

## Health

`GET /health` returns API/database status and version `2.7.0`.

## Session

`POST /v1/auth/session`

- Guest: `{ "deviceId": "uuid" }`
- Register/secure account: `{ "deviceId": "uuid", "name": "...", "email": "...", "password": "8-72 chars" }`
- Login: `{ "deviceId": "uuid", "email": "...", "password": "..." }`

Invalid credentials return `401 invalid_credentials`. A legacy beta account that must be secured on its original device returns `409 password_setup_required`.

## Trips

- `POST /v1/trips` — idempotent create/update by client-generated `tripId`.
- `POST /v1/trips/{tripId}/events` — unique by trip, timestamp, and event type.
- `POST /v1/trips/{tripId}/telemetry` — legacy single-payload compressed telemetry plus checksum metadata.
- `POST /v1/trips/{tripId}/telemetry/chunks` — Beta 4.8 resumable, checksummed telemetry chunks; each chunk is idempotent by trip ID + index. The API assembles the canonical telemetry asset only when every chunk is present and the complete sample timeline/checksum/count are verified.
- `POST /v1/trips/{tripId}/complete` — transactional server finalization.
- `GET /v1/trips` and `GET /v1/trips/{tripId}` — authenticated owner-only reads.
- `GET /v1/vehicles` and `POST /v1/vehicles` — authenticated owner-scoped canonical vehicle list/upsert. Vehicle IDs remain stable between Android SQLite, the linked website and Neon; user-entered vehicles remain unverified until an independent verification process exists.

Completion returns authoritative XP, reward points, safety score, eligibility, engine version, authoritativeDistanceM, and authoritativeDurationMs. Distance is reconstructed from persisted, timestamped GPS fixes; duration counts only evidence-covered intervals. The backend rejects impossible GPS jumps, timestamp mismatches and long evidence gaps. Client-supplied distanceM and durationMs are display-only and never affect eligibility or XP. Repeating completion returns the already-finalized values without duplicating ledgers.

Beta 4.8 chunk requests include `chunkIndex`, `chunkCount`, `totalSampleCount`, `chunkSampleCount`, `firstTimestamp`, `lastTimestamp`, `sha256` and GZIP/Base64 `data`. The mobile client sends up to 1,000 samples per chunk. A chunk acknowledgement with `complete:false` is not a finalized evidence upload; the final acknowledgement must set `complete:true` before `/complete` is called.

locationTimestampMs is required on every GPS-bearing telemetry sample. It is the epoch timestamp of the Android fused GPS fix; timestampMs remains the sensor sample timestamp. An older telemetry schema receives 409 gps_fix_timestamp_required and must be upgraded to Beta 4.4.

## Road context

`POST /v1/road/context` JSON fields (POST keeps precise coordinates out of normal URL logs):

```text
latitude, longitude                     required
previousLatitude, previousLongitude     required for confirmed segment matching
accuracyM, speedKmh, bearing             optional
```

The backend sends the GPS segment to Valhalla `trace_attributes` and returns normalized road class, name, OSM way identifier, snapped point, confidence, and speed-limit evidence where available.

Example source values are `VALHALLA_OSM`, `VALHALLA_OSM_SPEED_LIMIT`, and `NONE`. If no fresh trusted limit exists, Android applies no overspeed penalty.

## Live telemetry

- HTTP fallback: `POST /v1/live/trips/{tripId}/frames`
- WebSocket: `/v1/live/trips/{tripId}`
- Dashboard: `GET /v1/live/dashboard`

All require bearer authentication. Query-string tokens are not accepted.

Errors use `{ "error": { "code": "...", "message": "..." } }`.
