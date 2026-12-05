package com.credisafe.mobile.data

import android.content.Context
import com.credisafe.mobile.BuildConfig
import com.credisafe.mobile.data.api.CloudApi
import com.credisafe.mobile.data.api.EventUpload
import com.credisafe.mobile.data.api.TelemetryUploadRequest
import com.credisafe.mobile.data.api.TripUploadRequest
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Authenticator
import okhttp3.OkHttpClient
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit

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
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(CloudApi::class.java)
    }

    suspend fun checkHealth(): Boolean {
        return try {
            val response = api.checkHealth()
            response.isSuccessful && response.body()?.status == "ok"
        } catch (_: Exception) {
            false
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
        var lastError: Throwable? = null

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
                    throw Exception("Failed to create trip: ${createResponse.code()}")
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
                        throw Exception("Failed to upload events: ${eventResponse.code()}")
                    }
                }

                val samples = db.listSamples(trip.id, userId)
                if (samples.isNotEmpty()) {
                    val samplesJson = json.encodeToString(samples)
                    val compressedData = CompressionUtils.compress(samplesJson)
                    val sha256 = CompressionUtils.sha256(samplesJson)
                    val samplingRateHz = if (samples.size > 1) {
                        val spanSeconds =
                            (samples.last().timestampMs - samples.first().timestampMs)
                                .coerceAtLeast(1L) / 1000.0
                        ((samples.size - 1) / spanSeconds).coerceIn(0.1, 50.0)
                    } else 0.0

                    val telemetryRequest = TelemetryUploadRequest(
                        tripId = trip.id,
                        sampleCount = samples.size,
                        samplingRateHz = samplingRateHz,
                        firstTimestamp = samples.first().timestampMs,
                        lastTimestamp = samples.last().timestampMs,
                        compression = "GZIP",
                        contentType = "application/json",
                        sha256 = sha256,
                        data = compressedData,
                    )
                    val telemetryResponse = api.uploadTelemetry(trip.id, telemetryRequest)
                    if (!telemetryResponse.isSuccessful) {
                        throw Exception("Failed to upload telemetry: ${telemetryResponse.code()}")
                    }
                }

                val completeResponse = api.completeTrip(trip.id)
                val body = completeResponse.body()
                if (!completeResponse.isSuccessful || body?.success != true) {
                    val errorBody = completeResponse.errorBody()?.string().orEmpty()
                    if (completeResponse.code() == 409 && errorBody.contains("gps_fix_timestamp_required")) {
                        throw IllegalStateException(
                            "This journey was recorded before GPS-fix timestamps were supported. Update to Beta 4.4 and record a new journey; old pending GPS samples cannot be retroactively verified."
                        )
                    }
                    throw Exception("Failed to complete trip: ${completeResponse.code()}")
                }
                // Do not mark the trip synchronized until the server's full,
                // authoritative decision has been persisted locally.
                val authoritativeXp = body.authoritativeXp
                    ?: throw IllegalStateException("Server completed the trip without an authoritative XP decision.")
                val authoritativePoints = body.authoritativePoints
                    ?: throw IllegalStateException("Server completed the trip without an authoritative reward decision.")
                val authoritativeDistanceM = body.authoritativeDistanceM
                    ?: throw IllegalStateException("Server completed the trip without server-derived distance.")
                val authoritativeDurationMs = body.authoritativeDurationMs
                    ?: throw IllegalStateException("Server completed the trip without server-derived duration.")
                val eligible = body.eligible
                    ?: throw IllegalStateException("Server completed the trip without an eligibility decision.")
                val finalStatus = if (eligible) "VALIDATED" else "REJECTED"
                val breakdownJson = try {
                    json.encodeToString(body.breakdown)
                } catch (_: Exception) {
                    ""
                }
                db.updateAuthoritativeDecision(
                    trip.id,
                    authoritativeXp,
                    authoritativePoints,
                    body.authoritativeSafetyScore ?: trip.safetyScore,
                    finalStatus,
                    body.eligibilityReason ?: trip.eligibilityReason,
                    breakdownJson,
                    distanceM = authoritativeDistanceM,
                    durationMs = authoritativeDurationMs,
                )
                syncedCount++
            } catch (e: Exception) {
                db.updateSyncStatus(trip.id, "FAILED")
                lastError = e
            }
        }

        return if (lastError != null) {
            Result.failure(
                IllegalStateException(
                    "Synchronized $syncedCount journey(s); at least one journey still requires retry.",
                    lastError,
                )
            )
        } else {
            Result.success(syncedCount)
        }
    }
}
