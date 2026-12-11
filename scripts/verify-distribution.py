#!/usr/bin/env python3
from pathlib import Path
import json
import re
import sqlite3
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
failures: list[str] = []
ANDROID = "{http://schemas.android.com/apk/res/android}"


def git(*args: str):
    try:
        return subprocess.run(
            ["git", *args],
            cwd=ROOT,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except OSError:
        return None


def require_text(path: str, tokens: list[str]) -> str:
    p = ROOT / path
    if not p.exists():
        failures.append(f"Missing required file: {path}")
        return ""
    text = p.read_text(encoding="utf-8", errors="replace")
    for token in tokens:
        if token not in text:
            failures.append(f"{path} missing required token: {token}")
    return text


# Parse every tracked/source XML file we ship.
for xml_file in sorted((ROOT / "app" / "src" / "main" / "res").rglob("*.xml")):
    try:
        ET.parse(xml_file)
    except Exception as exc:
        failures.append(f"Invalid XML {xml_file.relative_to(ROOT)}: {exc}")

manifest_path = ROOT / "app/src/main/AndroidManifest.xml"
try:
    manifest = ET.parse(manifest_path).getroot()
except Exception as exc:
    failures.append(f"Invalid AndroidManifest.xml: {exc}")
    manifest = None

if manifest is not None:
    permissions = {n.attrib.get(ANDROID + "name") for n in manifest.findall("uses-permission")}
    required_permissions = {
        "android.permission.INTERNET",
        "android.permission.ACCESS_NETWORK_STATE",
        "android.permission.ACCESS_FINE_LOCATION",
        "android.permission.ACTIVITY_RECOGNITION",
        "com.google.android.gms.permission.ACTIVITY_RECOGNITION",
        "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_LOCATION",
    }
    for item in sorted(required_permissions - permissions):
        failures.append(f"Missing manifest permission: {item}")

    app = manifest.find("application")
    if app is None:
        failures.append("Missing <application>.")
    else:
        if app.attrib.get(ANDROID + "usesCleartextTraffic") != "false":
            failures.append("Cleartext traffic must be disabled.")
        if app.attrib.get(ANDROID + "allowBackup") != "false":
            failures.append("App backup must be disabled.")

        maps_nodes = [n for n in app.findall("meta-data") if n.attrib.get(ANDROID + "name") == "com.google.android.geo.API_KEY"]
        if maps_nodes:
            failures.append("Google Maps metadata must not be present in the Open Mobility build.")

gradle = require_text(
    "app/build.gradle.kts",
    [
        'applicationId = "com.credisafe.mobile"',
        "minSdk = 26",
        "targetSdk = 37",
        "version = release(37)",
        "minorApiLevel = 0",
        "CREDISAFE_VERSION_NAME",
        "CREDISAFE_VERSION_CODE",
        'configValue("CREDISAFE_VERSION_CODE", "39").toIntOrNull() ?: 39',
        'configValue("CREDISAFE_VERSION_NAME", "2.7.0-beta.4.11")',
        "DISTRIBUTION_CHANNEL",
        "MAP_STYLE_URL",
        "play-services-location",
        "org.maplibre.gl:android-sdk",
    ],
)

gradle_properties = require_text(
    "gradle.properties",
    [
        "CREDISAFE_VERSION_CODE=39",
        "CREDISAFE_VERSION_NAME=2.7.0-beta.4.11",
        "CREDISAFE_API_RELEASE_URL=https://credisafeandroid.onrender.com/v1/",
    ],
)

gitignore = require_text(
    ".gitignore",
    ["local.properties", ".env", "signing.properties", ".signing/", "release-output/"],
)

# Local secret/config files are allowed in a developer checkout, but they must
# be ignored and untracked. A clean overlay ZIP will not contain them.
inside = git("rev-parse", "--is-inside-work-tree")
git_ok = inside is not None and inside.returncode == 0
for rel in ["local.properties", "signing.properties", "backend/.env"]:
    p = ROOT / rel
    if not p.exists() or not git_ok:
        continue
    tracked = git("ls-files", "--error-unmatch", "--", rel)
    if tracked is not None and tracked.returncode == 0:
        failures.append(f"LOCAL SECRET/CONFIG IS TRACKED BY GIT: {rel}")
    ignored = git("check-ignore", "-q", "--", rel)
    if ignored is not None and ignored.returncode != 0:
        failures.append(f"Local secret/config is not ignored: {rel}")

required_files = [
    "app/src/main/java/com/credisafe/mobile/domain/Mobility.kt",
    "app/src/main/java/com/credisafe/mobile/domain/RoadContext.kt",
    "app/src/main/java/com/credisafe/mobile/domain/TripValidityEngine.kt",
    "app/src/main/java/com/credisafe/mobile/service/MobilityActivityManager.kt",
    "app/src/main/java/com/credisafe/mobile/service/MobilityActivityReceiver.kt",
    "app/src/main/java/com/credisafe/mobile/data/RoadContextRepository.kt",
    "app/src/main/java/com/credisafe/mobile/data/ServerTripMapper.kt",
    "app/src/test/java/com/credisafe/mobile/ServerTripMapperTest.kt",
    "app/src/main/java/com/credisafe/mobile/AccountStatusCard.kt",
    "backend/src/services/accountStatusService.ts",
    "backend/tests/unit/accountStatus.test.ts",
    "backend/src/services/androidAppStatus.ts",
    "backend/tests/unit/androidAppStatus.test.ts",
    "backend/migrations/20261205000100_android_app_status.sql",
    "docs/ANDROID_ACCOUNT_STATUS.md",
    "backend/src/services/roadContextService.ts",
    "backend/src/services/safetyRulesV2.ts",
    "backend/src/services/telemetryChunkService.ts",
    "backend/tests/unit/telemetryChunkService.test.ts",
    "backend/migrations/20261210000000_telemetry_chunk_uploads.sql",
    "backend/migrations/20261210000100_reward_ledger_conflict_target.sql",
    "app/src/main/java/com/credisafe/mobile/domain/MotionEventDetectorV2.kt",
    "app/src/main/java/com/credisafe/mobile/domain/SustainedOverspeedDetectorV2.kt",
    "backend/migrations/20260829000000_mobility_intelligence_v2_6.sql",
    "backend/migrations/20260831000000_open_mobility_v2_7.sql",
    "app/src/main/java/com/credisafe/mobile/OpenMobilityMap.kt",
    "START_HERE_V2_7.md",
    "FINAL_VALIDATION_REPORT_V2_7.md",
    "docs/OPEN_MOBILITY_V2_7.md",
    "docs/SECURITY_V2_7.md",
    "docs/DISTRIBUTION_V2_7.md",
    ".github/workflows/android-beta-release.yml",
    ".github/workflows/publish-beta4-2.yml",
    "scripts/build-beta.ps1",
    "scripts/create-beta-keystore.ps1",
]
for rel in required_files:
    if not (ROOT / rel).exists():
        failures.append(f"Missing required Open Mobility file: {rel}")

map_ui = require_text(
    "app/src/main/java/com/credisafe/mobile/OpenMobilityMap.kt",
    ["MapLibre.getInstance", "BuildConfig.MAP_STYLE_URL", "PolylineOptions", "OnDidFailLoadingMapListener", "styleStarted", "Retry map"],
)

telemetry_chunks_api = require_text(
    "backend/src/services/telemetryChunkService.ts",
    ["decodeTelemetryChunk", "assembleTelemetryChunks", "MAX_CHUNK_BYTES", "telemetry_assets", "telemetry_upload_chunks"],
)
telemetry_chunks_client = require_text(
    "app/src/main/java/com/credisafe/mobile/data/TripSyncManager.kt",
    ["chunked(1_000)", "uploadTelemetryChunk", "syncVehicles"],
)
telemetry_chunks_tests = require_text(
    "backend/tests/unit/telemetryChunkService.test.ts",
    ["rejects a missing chunk", "reassembles chunks in index order", "SHA-256"],
)
vehicle_sync_api = require_text(
    "backend/src/api/v1.ts",
    ["router.get('/vehicles'", "router.post('/vehicles'", "vehicleResponse", "vehicle_ownership_conflict"],
)
vehicle_sync_client = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ['@GET("vehicles")', '@POST("vehicles")', "VehicleUpsertRequest", "TelemetryChunkUploadRequest"],
)
vehicle_sync_db = require_text(
    "app/src/main/java/com/credisafe/mobile/data/Database.kt",
    ["registration_number", "vehicle_type", "is_primary", "upsertVehicles", "DB_VERSION = 11"],
)

mobility = require_text(
    "app/src/main/java/com/credisafe/mobile/domain/Mobility.kt",
    ["POSSIBLE_RAIL_TRANSIT", "NON_DRIVING_BLOCK_CONFIDENCE", "isFresh("],
)
road = require_text(
    "app/src/main/java/com/credisafe/mobile/domain/RoadContext.kt",
    ["speedLimitTrusted", "No fresh trusted speed limit", "ZoneProfileAccumulator"],
)
validity = require_text(
    "app/src/main/java/com/credisafe/mobile/domain/TripValidityEngine.kt",
    ["NOISE", "POSSIBLE_RAIL_TRANSIT", "shouldSync"],
)
xp_engine = require_text(
    "app/src/main/java/com/credisafe/mobile/domain/XpEngine.kt",
    ['const val VERSION = "2.7"', "Per-trip XP cap"],
)
service = require_text(
    "app/src/main/java/com/credisafe/mobile/service/TelemetryForegroundService.kt",
    [
        "MobilityActivityManager",
        "RoadContextRepository",
        "ROAD_CONTEXT_MIN_REFRESH_MS",
        "TripValidityEngine.assess",
        "locationTimestampMs = location?.time",
    ],
)

telemetry_model = require_text(
    "app/src/main/java/com/credisafe/mobile/data/Models.kt",
    ["locationTimestampMs: Long? = null"],
)
telemetry_sync = require_text(
    "app/src/main/java/com/credisafe/mobile/data/TripSyncManager.kt",
    ["authoritativeDistanceM", "authoritativeDurationMs"],
)
gps_metrics = require_text(
    "backend/src/services/safetyRulesV2.ts",
    ["GPS_METRICS_RULESET_V2", "deriveAuthoritativeTripMetricsV1", "locationTimestampMs", "blockingGpsIntegrityFlags"],
)

trip_reverification_api = require_text(
    "backend/src/api/v1.ts",
    ["router.post('/trips/:tripId/reverify'", "reverifyRejectedTrip"],
)
trip_reverification_service = require_text(
    "backend/src/services/tripService.ts",
    ["reverifyRejectedTrip", "GPS_METRICS_RULESET_V2", "reward_ledger"],
)
trip_reverification_client = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ['@POST("trips/{tripId}/reverify")', "reverifyRejectedTrip"],
)
trip_reverification_ui = require_text(
    "app/src/main/java/com/credisafe/mobile/MainActivity.kt",
    ["Recheck with current rules", "Recheck journey verification", "canReverifyRejectedTrip"],
)

backend_env = require_text(
    "backend/.env.example",
    ["VALHALLA_BASE_URL=", "VALHALLA_CLIENT_ID=", "VALHALLA_SPEED_LIMITS_TRUSTED=false", "CREDISAFE_WEB_LINK_SECRET="],
)

road_service = require_text(
    "backend/src/services/roadContextService.ts",
    ["trace_attributes", "X-Client-Id", "VALHALLA_SPEED_LIMITS_TRUSTED", "osm-way-"],
)
auth_service = require_text(
    "backend/src/auth/authService.ts",
    ["bcrypt.hash", "bcrypt.compare", "issuer: 'credisafe-api'", "audience: 'credisafe-android'"],
)
if "|| 'secret'" in auth_service or '|| "secret"' in auth_service:
    failures.append("Backend authentication must not ship with a default JWT secret.")

local_example = require_text(
    "local.properties.example",
    [
        "CREDISAFE_API_DEBUG_URL=https://credisafeandroid.onrender.com/v1/",
        "CREDISAFE_API_RELEASE_URL=https://credisafeandroid.onrender.com/v1/",
    ],
)
if "GOOGLE_MAPS_API_KEY" in local_example:
    failures.append("local.properties.example must not reference a Google Maps key.")

migration = require_text(
    "backend/migrations/20260829000000_mobility_intelligence_v2_6.sql",
    [
        "mobility_mode",
        "road_match_ratio",
        "idx_events_trip_time_type_unique",
    ],
)

workflow = require_text(
    ".github/workflows/android-beta-release.yml",
    [
        "BETA_KEYSTORE_BASE64",
        "assembleRelease",
        "bundleRelease",
    ],
)

web_bridge_api = require_text(
    "backend/src/api/webPlatform.ts",
    ["return authMiddleware(req, res, next)", "verifyWebRequestSignature", "router.get('/status'", "router.delete('/link'", "VALIDATED", "web_account_links"],
)

web_bridge_migration = require_text(
    "backend/migrations/20261205000000_web_platform_bridge.sql",
    ["CREATE TABLE IF NOT EXISTS public.web_account_links", "CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_user_external_unique", "UNVERIFIED"],
)

account_status_api = require_text(
    "backend/src/api/v1.ts",
    ["router.get('/account/me'", "router.post('/account/app-status'", "normalizeAndroidAppStatus", "buildAccountStatusPayload", "Cache-Control"],
)
app_status_service = require_text(
    "backend/src/services/androidAppStatus.ts",
    ["normalizeAndroidAppStatus", "website-beta", "versionCode"],
)
app_status_migration = require_text(
    "backend/migrations/20261205000100_android_app_status.sql",
    ["CREATE TABLE IF NOT EXISTS public.android_app_status", "version_code", "last_seen_at"],
)
app_status_client = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ['@POST("account/app-status")', "AppClientStatusRequest", "distributionChannel"],
)
app_status_auth = require_text(
    "app/src/main/java/com/credisafe/mobile/data/AuthRepository.kt",
    ["queueAppClientStatus", "BuildConfig.VERSION_NAME", "BuildConfig.VERSION_CODE"],
)
account_status_service = require_text(
    "backend/src/services/accountStatusService.ts",
    ["buildAccountStatusPayload", "importedVehicleCount", "supabase_user_id"],
)
account_status_tests = require_text(
    "backend/tests/unit/accountStatus.test.ts",
    ["active website link", "synthetic guest emails"],
)
account_status_android = require_text(
    "app/src/main/java/com/credisafe/mobile/AccountStatusCard.kt",
    ["ACCOUNT & WEBSITE CONNECTION", "SESSION VERIFIED", "WEBSITE CONNECTED", "pendingUploads", "CREDISAFE_WEBSITE_LINK_URL"],
)
account_status_api_client = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ['@GET("account/me")', "AccountMeResponse", "WebsiteConnectionResponse"],
)
account_status_auth = require_text(
    "app/src/main/java/com/credisafe/mobile/data/AuthRepository.kt",
    ["getAccountSummary", "getValidAccessToken(forceRefresh = true)"],
)
account_status_docs = require_text(
    "docs/ANDROID_ACCOUNT_STATUS.md",
    ["Unable to verify", "GET /v1/account/me", "Supabase subject IDs"],
)

beta45_workflow = require_text(
    ".github/workflows/publish-beta4-5.yml",
    ["VERSION: '2.7.0-beta.4.5'", "CODE: '33'", "Same signing certificate as published Beta 4.4: VERIFIED", "gh release create"],
)

beta48_workflow = require_text(
    ".github/workflows/publish-beta4-8.yml",
    ["VERSION: '2.7.0-beta.4.8'", "CODE: '36'", "Same signing certificate as published Beta 4.7: VERIFIED", "gh release create"],
)

beta49_workflow = require_text(
    ".github/workflows/publish-beta4-9.yml",
    ["workflow_dispatch", "v2.7.0-beta.4.9 is immutable", "publish-beta4-10.yml"],
)

beta410_workflow = require_text(
    ".github/workflows/publish-beta4-10.yml",
    ["workflow_dispatch", "v2.7.0-beta.4.10 is already published", "Backend-only changes deploy through Render"],
)
if "gh release create" in beta410_workflow:
    failures.append("Published Beta 4.10 publisher must remain retired; backend-only changes must not rebuild or republish an APK.")

beta411_workflow = require_text(
    ".github/workflows/publish-beta4-11.yml",
    [
        "workflow_dispatch:",
        "branches: [main]",
        "VERSION: '2.7.0-beta.4.11'",
        "CODE: '39'",
        "CREDISAFE_VERSION_CODE=39",
        "Same signing certificate as published Beta 4.10: VERIFIED",
        "gh release download v2.7.0-beta.4.10",
        "gh release create",
        "permissions:",
        "contents: write",
    ],
)
if "refs/heads/main" not in beta411_workflow:
    failures.append("Beta 4.11 publisher must only run from main.")
if 'test "$OLD_CERT" = "$NEW_CERT"' not in beta411_workflow:
    failures.append("Beta 4.11 publisher must enforce signing-certificate continuity before publication.")

sync_manager = require_text(
    "app/src/main/java/com/credisafe/mobile/data/TripSyncManager.kt",
    ["NonRetryableTripSyncException", "gps_fix_timestamp_required", '"BLOCKED"', "retryableFailureCount", "encodeDefaults = true", "tripSyncApiJson.asConverterFactory", "restoreServerHistory", "finalizeRestoredTrips"],
)
server_trip_api = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ["ServerTripDto", "Response<List<ServerTripDto>>"],
)
server_trip_mapper = require_text(
    "app/src/main/java/com/credisafe/mobile/data/ServerTripMapper.kt",
    ["toTripRecord", "SERVER_PENDING", "telemetryAvailable"],
)
server_trip_database = require_text(
    "app/src/main/java/com/credisafe/mobile/data/Database.kt",
    ["upsertServerTrips", "getServerPendingTrips", "SERVER_RETRY", "hasRetryableSyncTrips"],
)
trip_upload_contract = require_text(
    "app/src/main/java/com/credisafe/mobile/data/api/CloudApi.kt",
    ['val tripClassification: String = "ELIGIBLE"'],
)
trip_upload_regression_test = require_text(
    "app/src/test/java/com/credisafe/mobile/TripSyncRequestSerializationTest.kt",
    ["eligibleClassificationIsAlwaysIncludedInTheUploadPayload", "tripSyncApiJson", "tripClassification", "ELIGIBLE"],
)
sync_database = require_text(
    "app/src/main/java/com/credisafe/mobile/data/Database.kt",
    ["last_sync_error", "lastSyncError", "DB_VERSION = 11"],
)
sync_presentation = require_text(
    "app/src/main/java/com/credisafe/mobile/data/TripSyncPresentation.kt",
    ['"SYNC FAILED"', '"SYNC BLOCKED"', '"SYNC PENDING"', '"SERVER_PENDING"', '"SERVER_RETRY"'],
)
sync_presentation_tests = require_text(
    "app/src/test/java/com/credisafe/mobile/TripSyncPresentationTest.kt",
    ["failedDoesNotClaimThatARetryIsStillRunning", "legacyCompatibilityFailureIsShownAsBlocked"],
)
sync_ui = require_text(
    "app/src/main/java/com/credisafe/mobile/MainActivity.kt",
    ["Retry pending sync", "telemetry.syncRevision", "SYNC BLOCKED"],
)

# Background sync must never drop an enqueue received while a worker is active.
# The one-time chain serializes work; manual retry/login can replace a stale chain.
sync_worker = require_text(
    "app/src/main/java/com/credisafe/mobile/service/SyncWorker.kt",
    [
        "ExistingWorkPolicy.APPEND_OR_REPLACE",
        "ExistingWorkPolicy.REPLACE",
        "ExistingWorkPolicy.KEEP",
        "SyncRecoveryWorker.ensureScheduled",
        "fun enqueueForCompletedTrip",
        "fun enqueueAfterLogin",
        "fun enqueueForManualRetry",
        "fun enqueueForRecovery",
        "setRequiredNetworkType(NetworkType.CONNECTED)",
        "MAX_RETRY_ATTEMPTS = 8",
    ],
)
if "workManager.enqueueUniqueWork(UNIQUE_WORK_NAME, policy, request)" not in sync_worker:
    failures.append("All sync scheduling modes must use the same unique work chain.")

recovery_enqueue = sync_worker.split("fun enqueueForRecovery", 1)[1].split("private fun enqueue", 1)[0]
if "enqueue(context, ExistingWorkPolicy.KEEP)" not in recovery_enqueue:
    failures.append("Periodic recovery must not cancel an already-running sync worker.")

trip_sync_manager = require_text(
    "app/src/main/java/com/credisafe/mobile/data/TripSyncManager.kt",
    ["import kotlinx.coroutines.CancellationException", "catch (cancelled: CancellationException)", "throw cancelled"],
)
if trip_sync_manager.count("catch (cancelled: CancellationException)") != 5 or trip_sync_manager.count("throw cancelled") != 5:
    failures.append("Every suspendable trip-sync failure handler must propagate coroutine cancellation.")

# Execute the exact SQLite predicate against representative queue states. This
# proves recovery is account-scoped and excludes terminal/blocked/incomplete rows.
database_source = require_text(
    "app/src/main/java/com/credisafe/mobile/data/Database.kt",
    ["fun hasRetryableSyncTrips", "sync_status IN ('PENDING', 'FAILED', 'SYNCING')", "SERVER_PENDING", "SERVER_RETRY"],
)
method_start = database_source.find("fun hasRetryableSyncTrips(")
query_call = database_source.find("readableDatabase.rawQuery(", method_start)
query_start = database_source.find('"""', query_call) + 3 if query_call >= 0 else -1
query_end = database_source.find('"""', query_start) if query_start >= 3 else -1
if method_start < 0 or query_call < 0 or query_start < 3 or query_end < 0:
    failures.append("Could not extract the production retryable-trip SQLite query for regression testing.")
else:
    retry_query = database_source[query_start:query_end]
    retry_db = sqlite3.connect(":memory:")
    retry_db.execute(
        "CREATE TABLE trips (user_id TEXT, status TEXT, sync_status TEXT, trip_classification TEXT)"
    )
    retry_rows = [
        ("driver-a", "COMPLETED", "PENDING", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "FAILED", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "SYNCING", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "SERVER_PENDING", "SUSPICIOUS"),
        ("driver-a", "COMPLETED", "SERVER_RETRY", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "BLOCKED", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "SYNCED", "ELIGIBLE"),
        ("driver-a", "COMPLETED", "PENDING", "SUSPICIOUS"),
        ("driver-a", "RECORDING", "PENDING", "ELIGIBLE"),
        ("driver-b", "COMPLETED", "PENDING", "ELIGIBLE"),
        ("driver-b", "COMPLETED", "BLOCKED", "ELIGIBLE"),
    ]
    retry_db.executemany(
        "INSERT INTO trips (user_id, status, sync_status, trip_classification) VALUES (?, ?, ?, ?)",
        retry_rows,
    )
    for owner, expected in [("driver-a", 1), ("driver-b", 1), ("unknown-user", 0), ("", 0)]:
        actual = retry_db.execute(retry_query, (owner,)).fetchone()[0]
        if actual != expected:
            failures.append(f"Recovery SQLite predicate returned {actual} for {owner!r}; expected {expected}.")
    # An account containing only terminal/invalid work must never schedule recovery.
    retry_db.execute(
        "DELETE FROM trips WHERE user_id='driver-b' AND sync_status='PENDING'"
    )
    retry_db.execute(
        "INSERT INTO trips (user_id, status, sync_status, trip_classification) VALUES (?, ?, ?, ?)",
        ("driver-b", "COMPLETED", "BLOCKED", "ELIGIBLE"),
    )
    driver_b_recovered = retry_db.execute(retry_query, ("driver-b",)).fetchone()[0]
    if driver_b_recovered != 0:
        failures.append("Blocked-only account incorrectly triggered periodic recovery.")
    retry_db.close()

sync_recovery_worker = require_text(
    "app/src/main/java/com/credisafe/mobile/service/SyncRecoveryWorker.kt",
    [
        "PeriodicWorkRequestBuilder<SyncRecoveryWorker>",
        "ExistingPeriodicWorkPolicy.KEEP",
        "RECOVERY_INTERVAL_HOURS = 6L",
        "setRequiredNetworkType(NetworkType.CONNECTED)",
        "SyncWorker.enqueueForRecovery(applicationContext)",
        "hasSessionMaterial()",
        "hasRetryableSyncTrips(userId)",
    ],
)
if "api." in sync_recovery_worker or "TripSyncManager(" in sync_recovery_worker:
    failures.append("The periodic recovery worker must only re-arm the canonical sync worker, not upload independently.")

if "SyncWorker.enqueueAfterLogin(context)" not in sync_ui:
    failures.append("Successful login must restart a stale or failed sync chain.")
if "SyncWorker.enqueueForManualRetry(context)" not in sync_ui:
    failures.append("The explicit manual retry action must restart a stale or failed sync chain.")
trip_completion_sync = require_text(
    "app/src/main/java/com/credisafe/mobile/service/TelemetryForegroundService.kt",
    ["SyncWorker.enqueueForCompletedTrip(applicationContext)"],
)

web_bridge_workflow = require_text(
    ".github/workflows/publish-beta4-4.yml",
    ["VERSION: '2.7.0-beta.4.4'", "CODE: '32'", "BETA_KEYSTORE_BASE64", "Same signing certificate as published Beta 4.3: VERIFIED", "gh release create"],
)

auth_hotfix_workflow = require_text(
    ".github/workflows/publish-beta4-2.yml",
    [
        "BETA_KEYSTORE_BASE64",
        "assembleRelease",
        "bundleRelease",
        "VERSION: '2.7.0-beta.4.2'",
        "CODE: '30'",
        "Same signing certificate as published Beta 4.1: VERIFIED",
    ],
)

active_sources = [
    ROOT / "app/build.gradle.kts",
    ROOT / "app/src/main/AndroidManifest.xml",
    ROOT / "backend/src/services/roadContextService.ts",
    ROOT / ".github/workflows/android-beta-release.yml",
]
for source in active_sources:
    text = source.read_text(encoding="utf-8", errors="replace")
    for legacy in ["GOOGLE_MAPS_API_KEY", "play-services-maps", "maps-compose", "roads.googleapis.com"]:
        if legacy in text:
            failures.append(f"Legacy Google Maps dependency remains in {source.relative_to(ROOT)}: {legacy}")

# Basic template/json sanity where applicable.
for json_file in sorted(ROOT.rglob("*.json")):
    if any(part in {"node_modules", "build"} for part in json_file.parts):
        continue
    try:
        json.loads(json_file.read_text(encoding="utf-8"))
    except Exception as exc:
        failures.append(f"Invalid JSON {json_file.relative_to(ROOT)}: {exc}")

# Obvious accidental secret/placeholders in shipped source.
for file in ROOT.rglob("*"):
    if not file.is_file():
        continue
    if any(part in {".git", "node_modules", "build", ".gradle", ".signing", "release-output"} for part in file.parts):
        continue
    if file.suffix.lower() not in {".kt", ".kts", ".ts", ".md", ".xml", ".properties", ".yml", ".yaml", ".example", ".sql"}:
        continue
    text = file.read_text(encoding="utf-8", errors="replace")
    if "YOUR_API_KEY_HERE" in text:
        failures.append(f"Legacy API key placeholder remains in {file.relative_to(ROOT)}.")

if failures:
    print("CrediSafe unified verification FAILED:")
    for failure in failures:
        print(" -", failure)
    sys.exit(1)

print("CrediSafe v2.7.0-beta.4.11 Android distribution and background sync recovery verification PASSED.")
print("MapLibre + OSM/Valhalla + secure auth + Trip Validity + server authority are present.")
print("Local config/secrets may exist locally only when untracked and ignored.")
