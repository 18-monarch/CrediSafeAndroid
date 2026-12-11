package com.credisafe.mobile.data

import android.content.Context
import com.credisafe.mobile.BuildConfig
import com.credisafe.mobile.data.api.CloudApi
import com.credisafe.mobile.data.api.EventUpload
import com.credisafe.mobile.data.api.TelemetryChunkUploadRequest
import com.credisafe.mobile.data.api.TripUploadRequest
import com.credisafe.mobile.data.api.UploadResponse
import com.credisafe.mobile.data.api.VehicleUpsertRequest
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Authenticator
import okhttp3.OkHttpClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import retrofit2.Response
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit

class NonRetryableTripSyncException(message: String) : IllegalStateException(message)

// API DTO defaults are contract values (for example ELIGIBLE), not omitted
// data. Keep this converter separate from the compact sensor-sample JSON below.
internal val tripSyncApiJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

class TripSyncManager(context: Context) {
    private val db = CrediSafeDb(context.applicationContext)
    private val auth = AuthManager(context.applicationContext)

    private val json = Json { ignoreUnknownKeys = true }

    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val original = chain.request()
            val request = original.newBuilder().apply {
                auth.getAuthToken()
                    ?.takeIf { it.isNotBlank() }
                    ?.let { header("Authorization", "Bearer $it") }
            }.method(original.method, original.body).build()
            chain.proceed(request)
        }
        .authenticator(Authenticator { _, response ->
            // Retry a rejected request at most once, without exposing tokens in logs.
            if (response.priorResponse != null) return@Authenticator null
            val sent = response.request.header("Authorization")
            val alreadyRotated = auth.getAuthToken()
            val next = if (alreadyRotated != null && sent != "Bearer $alreadyRotated") {
                alreadyRotated
            } else {
                runBlocking { auth.getValidAccessToken(forceRefresh = true) }
            }
            if (next.isNullOrBlank()) null
            else response.request.newBuilder()
                .header("Authorization", "Bearer $next")
                .build()
        })
        .build()

    private val api: CloudApi by lazy {
        Retrofit.Builder()
            .baseUrl(BuildConfig.CREDISAFE_API_BASE_URL)
            .client(client)
            .addConverterFactory(tripSyncApiJson.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(CloudApi::class.java)
    }

    private fun <T> httpFailure(stage: String, response: Response<T>): IllegalStateException {
        val rawBody = runCatching { response.errorBody()?.string().orEmpty() }.getOrDefault("")
        return httpFailure(stage, response.code(), rawBody)
    }

    private fun httpFailure(stage: String, code: Int, rawBody: String): IllegalStateException {
        val errorDetails = runCatching {
            val root = JSONObject(rawBody)
            val nestedError = root.optJSONObject("error")
            val message = listOf(
                root.optString("message"),
                nestedError?.optString("message").orEmpty(),
                nestedError?.optString("code").orEmpty(),
                root.optString("error"),
            ).firstOrNull { it.isNotBlank() && it != "null" }
            val requestId = root.optString("requestId").takeIf { it.isNotBlank() && it != "null" }
            listOfNotNull(message?.take(150), requestId?.let { "Reference: $it" }).joinToString(" · ")
                .takeIf { it.isNotBlank() }
        }.getOrNull()

        val suffix = errorDetails?.let { ": $it" }.orEmpty()
        return IllegalStateException("$stage (HTTP $code)$suffix".take(360))
    }

    suspend fun checkHealth(): Boolean {
        return try {
            val response = api.checkHealth()
            response.isSuccessful && response.body()?.status == "ok"
        } catch (_: Exception) {
            false
        }
    }

    private fun persistAuthoritativeDecision(
        tripId: String,
        body: UploadResponse,
        fallbackSafetyScore: Int? = null,
    ) {
        val xp = body.authoritativeXp
            ?: throw IllegalStateException("The server did not return an authoritative XP decision.")
        val points = body.authoritativePoints
            ?: throw IllegalStateException("The server did not return an authoritative reward decision.")
        val distanceM = body.authoritativeDistanceM
            ?: throw IllegalStateException("The server did not return server-derived distance.")
        val durationMs = body.authoritativeDurationMs
            ?: throw IllegalStateException("The server did not return server-derived duration.")
        val eligible = body.eligible
            ?: throw IllegalStateException("The server did not return an eligibility decision.")
        val breakdownJson = runCatching { json.encodeToString(body.breakdown) }.getOrDefault("")
        db.updateAuthoritativeDecision(
            tripId = tripId,
            xp = xp,
            points = points,
            safetyScore = body.authoritativeSafetyScore ?: fallbackSafetyScore,
            status = if (eligible) "VALIDATED" else "REJECTED",
            eligibilityReason = body.eligibilityReason,
            breakdownJson = breakdownJson,
            distanceM = distanceM,
            durationMs = durationMs,
        )
    }

    /** Restore authenticated, server-owned journey history after login or reinstall. */
    suspend fun restoreServerHistory(): Result<Int> {
        val userId = auth.getUserId()
            ?: return Result.failure(IllegalStateException("Sign in to restore your CrediSafe journey history."))
        if (!auth.hasSessionMaterial()) {
            return Result.failure(IllegalStateException("Cloud session expired; sign in to restore journey history."))
        }
        return try {
            val pageSize = 100
            val restoredRows = mutableListOf<TripRecord>()
            var offset = 0
            while (true) {
                val response = api.listTrips(limit = pageSize, offset = offset)
                if (!response.isSuccessful) throw httpFailure("Journey history download failed", response)
                val page = response.body().orEmpty()
                val mappedPage = page.mapNotNull { it.toTripRecord() }
                if (mappedPage.size != page.size) {
                    throw IllegalStateException("The server returned a journey with an unsupported timestamp; local history was left unchanged.")
                }
                restoredRows.addAll(mappedPage)
                offset += page.size
                if (page.size < pageSize) break
            }
            Result.success(db.upsertServerTrips(userId, restoredRows))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    /**
     * Verify cloud-backed COMPLETED trips using their existing server telemetry
     * asset. This path never re-uploads evidence that may no longer exist locally.
     */
    suspend fun finalizeRestoredTrips(): Result<Int> {
        val userId = auth.getUserId()
            ?: return Result.failure(IllegalStateException("Sign in to verify saved cloud journeys."))
        if (!auth.hasSessionMaterial()) {
            return Result.failure(IllegalStateException("Cloud session expired; sign in to verify saved cloud journeys."))
        }
        val pending = db.getServerPendingTrips(userId)
        if (pending.isEmpty()) return Result.success(0)

        var finalizedCount = 0
        var retryableFailureCount = 0
        var lastRetryableError: Throwable? = null
        for (trip in pending) {
            try {
                // Keep SERVER_PENDING while the request is in flight. If Android
                // process death interrupts it, the next worker can safely retry.
                val response = api.completeTrip(trip.id)
                val body = response.body()
                if (!response.isSuccessful || body?.success != true) {
                    val errorBody = response.errorBody()?.string().orEmpty()
                    if (response.code() == 409 && errorBody.contains("gps_fix_timestamp_required", ignoreCase = true)) {
                        db.updateSyncStatus(
                            trip.id,
                            "BLOCKED",
                            "This saved journey uses an older GPS format. Its evidence is preserved, but the server cannot verify it under the current GPS contract.",
                        )
                        continue
                    }
                    if (!response.isSuccessful) {
                        throw httpFailure("Saved cloud journey verification failed", response.code(), errorBody)
                    }
                    throw IllegalStateException(
                        body?.message?.takeIf { it.isNotBlank() }
                            ?: "The server has not confirmed this saved journey yet.",
                    )
                }
                persistAuthoritativeDecision(trip.id, body, trip.safetyScore)
                finalizedCount++
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val message = error.message
                    ?.replace(Regex("\\s+"), " ")
                    ?.trim()
                    ?.take(400)
                    ?.takeIf { it.isNotBlank() }
                    ?: error::class.java.simpleName.ifBlank { "Unknown server verification error" }
                db.updateSyncStatus(trip.id, "SERVER_RETRY", message)
                retryableFailureCount++
                lastRetryableError = error
            }
        }

        return if (retryableFailureCount > 0) {
            Result.failure(
                IllegalStateException(
                    "Verified $finalizedCount saved journey(s); $retryableFailureCount cloud journey(s) still need verification.",
                    lastRetryableError,
                ),
            )
        } else {
            Result.success(finalizedCount)
        }
    }

    suspend fun syncPendingTrips(): Result<Int> {
        val userId = auth.getUserId()
            ?: return Result.failure(IllegalStateException("Sign in to sync recorded journeys."))
        if (!auth.hasSessionMaterial()) {
            return Result.failure(IllegalStateException("Cloud session expired; sign in to sync journeys."))
        }
        val pending = db.getPendingTrips(userId)
        if (pending.isEmpty()) return Result.success(0)

        var syncedCount = 0
        var retryableFailureCount = 0
        var lastRetryableError: Throwable? = null

        for (trip in pending) {
            try {
                db.updateSyncStatus(trip.id, "SYNCING")

                val flags = try {
                    val arr = JSONArray(trip.antiGamingFlagsJson ?: "[]")
                    List(arr.length()) { arr.getString(it) }
                } catch (_: Exception) {
                    emptyList()
                }

                val createRequest = TripUploadRequest(
                    tripId = trip.id,
                    userId = auth.getUserId(),
                    startedAt = trip.startedAt,
                    endedAt = trip.endedAt,
                    distanceM = trip.distanceM,
                    durationMs = trip.durationMs,
                    avgSpeedKmh = trip.avgSpeedKmh,
                    maxSpeedKmh = trip.maxSpeedKmh,
                    gpsQuality = trip.gpsQuality,
                    sensorQuality = trip.sensorQuality,
                    safetyScore = trip.safetyScore,
                    xp = trip.xp,
                    rewardPoints = trip.rewardPoints,
                    telemetryQuality = trip.telemetryQuality ?: 0.0,
                    antiGamingFlags = flags,
                    engineVersion = trip.engineVersion,
                    tripClassification = trip.tripClassification,
                    eligibilityReason = trip.eligibilityReason,
                    roadZoneType = trip.roadZoneType,
                    roadName = trip.roadName,
                    roadPlaceId = trip.roadPlaceId,
                    roadSpeedLimitKmh = trip.roadSpeedLimitKmh,
                    roadContextConfidence = trip.roadContextConfidence,
                    roadContextSource = trip.roadContextSource,
                    zoneProfileJson = trip.zoneProfileJson,
                    mobilityMode = trip.mobilityMode,
                    mobilityConfidence = trip.mobilityConfidence,
                    mobilityReason = trip.mobilityReason,
                    roadMatchRatio = trip.roadMatchRatio,
                    events = emptyList(),
                )

                val createResponse = api.createTrip(createRequest)
                if (!createResponse.isSuccessful) {
                    throw httpFailure("Trip upload failed", createResponse)
                }

                val events = db.listEvents(trip.id, userId).map {
                    EventUpload(
                        timestampMs = it.timestampMs,
                        type = it.type.name,
                        severity = it.severity.name,
                        confidence = it.confidence,
                        speedKmh = it.speedKmh,
                        longitudinalAccel = it.longitudinalAccel,
                        lateralAccel = it.lateralAccel,
                        detail = it.detail,
                    )
                }
                if (events.isNotEmpty()) {
                    val eventResponse = api.uploadEvents(trip.id, events)
                    if (!eventResponse.isSuccessful) {
                        throw httpFailure("Driving-event upload failed", eventResponse)
                    }
                }

                val samples = db.listSamples(trip.id, userId)
                if (samples.isNotEmpty()) {
                    // Bounded chunks keep each Base64 JSON request below common
                    // proxy/parser limits. Retries reuse tripId + chunkIndex.
                    val chunks = samples.chunked(1_000)
                    chunks.forEachIndexed { index, chunk ->
                        val chunkJson = json.encodeToString(chunk)
                        val telemetryRequest = TelemetryChunkUploadRequest(
                            tripId = trip.id,
                            chunkIndex = index,
                            chunkCount = chunks.size,
                            totalSampleCount = samples.size,
                            chunkSampleCount = chunk.size,
                            firstTimestamp = chunk.first().timestampMs,
                            lastTimestamp = chunk.last().timestampMs,
                            sha256 = CompressionUtils.sha256(chunkJson),
                            data = CompressionUtils.compress(chunkJson),
                        )
                        val response = api.uploadTelemetryChunk(trip.id, telemetryRequest)
                        if (!response.isSuccessful) {
                            throw httpFailure("GPS and sensor chunk ${index + 1}/${chunks.size} failed", response)
                        }
                        val acknowledgement = response.body()
                        if (acknowledgement?.success != true) {
                            throw IllegalStateException(
                                acknowledgement?.message ?: "The server did not acknowledge telemetry chunk ${index + 1}."
                            )
                        }
                        if (index == chunks.lastIndex && acknowledgement.complete != true) {
                            throw IllegalStateException("The server has not assembled the complete GPS and sensor evidence stream yet.")
                        }
                    }
                }

                val completeResponse = api.completeTrip(trip.id)
                val body = completeResponse.body()
                if (!completeResponse.isSuccessful || body?.success != true) {
                    val errorBody = completeResponse.errorBody()?.string().orEmpty()
                    if (completeResponse.code() == 409 && errorBody.contains("gps_fix_timestamp_required", ignoreCase = true)) {
                        throw NonRetryableTripSyncException(
                            "This journey was recorded with an older GPS format. Update CrediSafe to Beta 4.4 or newer and record a new journey; the missing GPS-fix timestamps in this existing recording cannot be recovered."
                        )
                    }
                    if (!completeResponse.isSuccessful) {
                        throw httpFailure("Journey verification failed", completeResponse.code(), errorBody)
                    }
                    throw IllegalStateException(
                        body?.message?.takeIf { it.isNotBlank() }
                            ?: "The server did not confirm journey verification."
                    )
                }
                // Only a complete server decision can change local progression.
                persistAuthoritativeDecision(trip.id, body, trip.safetyScore)
                syncedCount++
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                val message = e.message
                    ?.replace(Regex("\\s+"), " ")
                    ?.trim()
                    ?.take(400)
                    ?.takeIf { it.isNotBlank() }
                    ?: e::class.java.simpleName.ifBlank { "Unknown sync error" }
                val blocked = e is NonRetryableTripSyncException
                db.updateSyncStatus(trip.id, if (blocked) "BLOCKED" else "FAILED", message)

                // A blocked legacy journey is excluded from future batches. Only
                // transient failures should keep WorkManager's retry chain active.
                if (!blocked) {
                    retryableFailureCount++
                    lastRetryableError = e
                }
            }
        }

        return if (retryableFailureCount > 0) {
            val lastMessage = lastRetryableError?.message.orEmpty()
            Result.failure(
                IllegalStateException(
                    "Synchronized $syncedCount journey(s); $retryableFailureCount journey(s) still require retry. $lastMessage",
                    lastRetryableError,
                )
            )
        } else {
            Result.success(syncedCount)
        }
    }

    /**
     * Requests a safe server-side recheck for a previously rejected journey.
     * The API only reopens old rejected trips with no XP/reward ledger entries.
     */
    suspend fun reverifyRejectedTrip(tripId: String): Result<com.credisafe.mobile.data.api.UploadResponse> {
        if (auth.getUserId().isNullOrBlank()) {
            return Result.failure(IllegalStateException("Sign in to recheck this journey."))
        }
        if (!auth.hasSessionMaterial()) {
            return Result.failure(IllegalStateException("Cloud session expired; sign in again to recheck this journey."))
        }
        return try {
            val response = api.reverifyRejectedTrip(tripId)
            val body = response.body()
            if (!response.isSuccessful || body?.success != true) {
                throw httpFailure("Journey recheck failed", response)
            }

            val xp = body.authoritativeXp
                ?: throw IllegalStateException("The server did not return an authoritative XP result.")
            val points = body.authoritativePoints
                ?: throw IllegalStateException("The server did not return an authoritative reward result.")
            val distanceM = body.authoritativeDistanceM
                ?: throw IllegalStateException("The server did not return verified distance.")
            val durationMs = body.authoritativeDurationMs
                ?: throw IllegalStateException("The server did not return verified duration.")
            val eligible = body.eligible
                ?: throw IllegalStateException("The server did not return an eligibility decision.")
            val breakdownJson = runCatching { json.encodeToString(body.breakdown) }.getOrDefault("")

            db.updateAuthoritativeDecision(
                tripId = tripId,
                xp = xp,
                points = points,
                safetyScore = body.authoritativeSafetyScore,
                status = if (eligible) "VALIDATED" else "REJECTED",
                eligibilityReason = body.eligibilityReason,
                breakdownJson = breakdownJson,
                distanceM = distanceM,
                durationMs = durationMs,
            )
            Result.success(body)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    /**
     * Reconciles this device's local vehicles with the canonical Neon registry.
     * Server rows win on ID conflicts; local-only vehicles are uploaded first.
     */
    suspend fun syncVehicles(): Result<Int> {
        val userId = auth.getUserId()
            ?: return Result.failure(IllegalStateException("Sign in to sync your vehicles."))
        if (!auth.hasSessionMaterial()) {
            return Result.failure(IllegalStateException("Cloud session expired; sign in to sync vehicles."))
        }
        return try {
            val initial = api.listVehicles()
            if (!initial.isSuccessful) throw httpFailure("Vehicle list download failed", initial)
            val remote = initial.body().orEmpty()
            val remoteIds = remote.mapTo(mutableSetOf()) { it.id }
            val localOnly = db.listVehicles(userId).filterNot { it.id in remoteIds }
            val canonicalPrimaryExists = remote.any { it.isPrimary }
            val selectedPrimaryId = if (canonicalPrimaryExists) null
                else localOnly.firstOrNull { it.isPrimary }?.id
                    ?: remote.firstOrNull()?.id
                    ?: localOnly.firstOrNull()?.id

            localOnly.forEach { vehicle ->
                val response = api.upsertVehicle(
                    VehicleUpsertRequest(
                        id = vehicle.id,
                        make = vehicle.make,
                        model = vehicle.model,
                        registrationNumber = vehicle.registrationNumber,
                        vehicleType = vehicle.vehicleType,
                        isPrimary = vehicle.id == selectedPrimaryId,
                    )
                )
                if (!response.isSuccessful || response.body()?.id != vehicle.id) {
                    throw httpFailure("Vehicle upload failed", response)
                }
            }

            if (!canonicalPrimaryExists && selectedPrimaryId != null && selectedPrimaryId in remoteIds) {
                val primary = remote.first { it.id == selectedPrimaryId }
                val response = api.upsertVehicle(
                    VehicleUpsertRequest(
                        id = primary.id,
                        make = primary.make,
                        model = primary.model,
                        registrationNumber = primary.registrationNumber,
                        vehicleType = primary.vehicleType,
                        isPrimary = true,
                    )
                )
                if (!response.isSuccessful) throw httpFailure("Primary vehicle synchronization failed", response)
            }

            val latest = api.listVehicles()
            if (!latest.isSuccessful) throw httpFailure("Vehicle refresh failed", latest)
            val authoritativeVehicles = latest.body().orEmpty().map { vehicle ->
                Vehicle(
                    id = vehicle.id,
                    make = vehicle.make,
                    model = vehicle.model,
                    registrationNumber = vehicle.registrationNumber,
                    vehicleType = vehicle.vehicleType,
                    isPrimary = vehicle.isPrimary,
                )
            }
            db.upsertVehicles(userId, authoritativeVehicles)
            Result.success(authoritativeVehicles.size)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

}
