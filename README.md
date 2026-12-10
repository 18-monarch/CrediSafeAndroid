# CrediSafe Android v2.7 — Open Mobility Beta 4.9

CrediSafe is a native Android telematics beta for recording journeys, rejecting non-driving activity, estimating driving safety, and synchronizing server-authoritative XP.

## What v2.7 changes

- Replaces Google Maps Platform with MapLibre Native and the OpenFreeMap Liberty style.
- Uses OpenStreetMap-derived Valhalla map matching through the CrediSafe backend.
- Requires no Google Maps key, billing account, or Maps SDK.
- Keeps Google Play services only for fused location and Activity Recognition.
- Hashes passwords with bcrypt and verifies them on login.
- Strengthens JWT validation, rate limiting, HTTP headers, CORS, and live-dashboard access.
- Keeps overspeed penalties disabled unless a fresh, concrete speed limit is explicitly trusted.
- Derives reward-bearing distance and evidence-covered duration from persisted GPS fixes on the server.
- Rejects missing GPS-fix timestamps, impossible jumps, low aggregate GPS coverage and prolonged GPS outages before XP awards; short intermittent gaps are excluded from rewarded segments but do not automatically invalidate a well-covered route.
- Returns server-derived distance/duration so the app replaces provisional local values.
- Keeps server safety/XP results authoritative and ledger writes idempotent.

## Architecture

```text
Android GNSS + IMU + Activity Recognition
        |
        +--> local SQLite + immediate safety preview
        +--> MapLibre + OpenFreeMap visual map
        +--> CrediSafe API
                 |
                 +--> Valhalla / OpenStreetMap road matching
                 +--> trip validation + anti-gaming checks
                 +--> server safety + XP authority
                 +--> Neon PostgreSQL
```

Map tiles never decide safety or XP. A tile outage cannot invalidate a trip. Road matching is a separate backend signal and safely degrades to unknown.

## Data authority contract

CrediSafe follows one rule: **the phone collects the evidence, the backend owns the truth, and the website presents the truth.**

1. **Android collects and preserves evidence.** The app records GPS fixes (including the original location-fix timestamps), phone-motion samples and driving events in local SQLite. On-device scoring is an immediate preview only. Completed eligible journeys remain pending until the cloud confirms them. WorkManager uploads pending trips when a network is available; failed records remain on the device for a later retry.
2. **The backend is authoritative.** Authenticated API requests upload trip metadata, events and compressed telemetry. The server verifies the telemetry payload and derives reward-bearing distance and duration from persisted GPS fixes. It applies evidence and anti-gaming checks, then writes the final trip status and XP/reward ledgers transactionally. Client-supplied XP, reward points, safety score, distance and duration are never accepted as the final award decision.
3. **The website is a read-only presentation of verified results.** A linked website account reads the Android API endpoint `/v1/web/me`. That endpoint returns only server-validated trips and account totals from the backend ledgers. The website does not create driving awards from browser GPS. When a valid linked session is present, backend errors are surfaced instead of falling back to browser-generated progress.
4. **Local and cloud states stay distinct.** A locally recorded or pending trip is a preview, not a verified journey. The Android app updates its local cache only after it receives the server's authoritative completion response. The website shows a trip only after the backend records it as `VALIDATED`.

Beta 4.9 uploads GPS and sensor evidence as bounded GZIP/Base64 chunks of 1,000 samples with an SHA-256 checksum per chunk. Each request stays below the 4 MB Express JSON limit. The API stores chunks idempotently by trip ID and index, verifies the complete chronological sample stream, then atomically assembles the existing authoritative telemetry asset. Limits are 1.5 MB compressed/2 MB decoded per chunk and 25 MB decoded per complete trip; incomplete or corrupt uploads cannot be finalized.

## Android identity

```text
Package: com.credisafe.mobile
Version: 2.7.0-beta.4.9
Version code: 37
Minimum Android: Android 8.0 / API 26
Default API: https://credisafeandroid.onrender.com/v1/
```

Reuse the same beta signing key used for v2.5/v2.6 so existing installations can update without uninstalling.

## Quick start

1. Copy `local.properties.example` to `local.properties` and keep Android Studio's `sdk.dir` line.
2. Restore the existing local `signing.properties` and `.signing/credisafe-beta.keystore` files.
3. Run:

```powershell
python .\scripts\verify-distribution.py
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\build-beta.ps1"
```

No map API key is required. Build output is written to `release-output/`.

## Backend setup

From `backend/`:

```bash
npm ci
npm run typecheck
```

Create `.env` from `.env.example`. Set a strong random `JWT_SECRET` of at least 32 characters and the Neon `DATABASE_URL`.

Apply migrations in filename order, including:

```text
20260829000000_mobility_intelligence_v2_6.sql
20260831000000_open_mobility_v2_7.sql
20260831000001_xp_progression_v2_7.sql
20261024000000_refresh_sessions.sql
202610300001_operations_center_v2.sql
20261205000000_web_platform_bridge.sql
```

The public Valhalla endpoint is a fair-use beta default. Set `VALHALLA_BASE_URL` to a CrediSafe-controlled Valhalla deployment before production scale.

## Unified website account bridge

The website remains a separate client. During the transition it keeps Supabase Auth for website sign-in, then the user explicitly links an Android account by authenticating with that account's existing email and password. Matching email addresses never merge accounts automatically.

The Android API + Neon remains authoritative for account IDs, validated trips, confirmed XP and reward points. Website profile and vehicle records are imported additively; existing Android profile fields are preserved and website-imported vehicles remain UNVERIFIED. Historical trips, telemetry and ledgers are never copied or re-awarded.

Before enabling account linking:

1. Back up Neon and apply migrations in filename order, including `20261205000000_web_platform_bridge.sql`.
2. Set `CREDISAFE_WEB_LINK_SECRET` to the same random 32+ character secret on Render and Vercel.
3. Set Vercel `CREDISAFE_API_URL=https://credisafeandroid.onrender.com`.
4. Redeploy the Android API and website.
5. Run the explicit link + verified-history acceptance tests in `docs/UNIFIED_ACCOUNT_BRIDGE.md`.

The website stores Android session tokens only in a server-issued HttpOnly cookie and makes signed server-to-server API requests. The browser never receives the Android tokens.

## Honest system limits

- Activity Recognition cannot reliably distinguish private car from bus.
- Possible rail/transit is conservative and never inferred from provider downtime alone.
- OpenStreetMap speed-limit coverage varies. Unknown or untrusted limits never create penalties.
- OpenFreeMap's public service has no SLA; production can switch to a self-hosted style/tiles without rewriting the app.
- The current score is a versioned beta model, not an insurance-certified risk score.

## Acceptance tests

Test a normal drive, accidental short trip, walk, bicycle if practical, screen-off/background journey, offline recording, map/road-provider outage, sync retry, password failure, duplicate completion, and install-over-update from the previous signed beta.

See `START_HERE_V2_7.md`, `docs/OPEN_MOBILITY_V2_7.md`, and `docs/SECURITY_V2_7.md`.
