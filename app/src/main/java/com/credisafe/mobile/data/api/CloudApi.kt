package com.credisafe.mobile.data.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.json.JsonElement
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

@Serializable
data class AuthRequest(
    val deviceId: String,
    val email: String? = null,
    val password: String? = null,
    val name: String? = null,
    val clientSecret: String? = null,
)

@Serializable
data class AuthResponse(
    val accessToken: String,
    val expiresIn: Long,
    val userId: String,
    val refreshToken: String? = null,
    val refreshExpiresIn: Long? = null,
)

@Serializable
data class RefreshSessionRequest(
    val deviceId: String,
    val refreshToken: String,
)

@Serializable
data class AuthApiErrorEnvelope(
    val error: AuthApiError? = null,
)

@Serializable
data class AuthApiError(
    val code: String? = null,
    val message: String? = null,
)

@Serializable
data class TripUploadRequest(
    val tripId: String,
    val userId: String? = null,
    val vehicleId: String? = null,
    val startedAt: Long,
    val endedAt: Long?,
    val distanceM: Double,
    val durationMs: Long,
    val avgSpeedKmh: Double = 0.0,
    val maxSpeedKmh: Double = 0.0,
    val gpsQuality: Double = 0.0,
    val sensorQuality: Double = 0.0,
    val safetyScore: Int?,
    val xp: Int?,
    val rewardPoints: Int?,
    val telemetryQuality: Double,
    val antiGamingFlags: List<String>,
    val engineVersion: String? = null,
    val tripClassification: String = "ELIGIBLE",
    val eligibilityReason: String? = null,
    val roadZoneType: String = "UNKNOWN",
    val roadName: String? = null,
    val roadPlaceId: String? = null,
    val roadSpeedLimitKmh: Double? = null,
    val roadContextConfidence: Double = 0.0,
    val roadContextSource: String = "NONE",
    val zoneProfileJson: String? = null,
    val mobilityMode: String = "UNKNOWN",
    val mobilityConfidence: Int = 0,
    val mobilityReason: String? = null,
    val roadMatchRatio: Double = 0.0,
    val events: List<EventUpload>,
)

@Serializable
data class EventUpload(
    val timestampMs: Long,
    val type: String,
    val severity: String,
    val confidence: Double,
    val speedKmh: Double = 0.0,
    val longitudinalAccel: Double = 0.0,
    val lateralAccel: Double = 0.0,
    val detail: String?,
)

@Serializable
data class TelemetryUploadRequest(
    val tripId: String,
    val sampleCount: Int,
    val samplingRateHz: Double,
    val firstTimestamp: Long,
    val lastTimestamp: Long,
    val compression: String,
    val contentType: String,
    val sha256: String,
    val data: String,
)

@Serializable
data class TelemetryChunkUploadRequest(
    val tripId: String,
    val chunkIndex: Int,
    val chunkCount: Int,
    val totalSampleCount: Int,
    val chunkSampleCount: Int,
    val firstTimestamp: Long,
    val lastTimestamp: Long,
    val sha256: String,
    val data: String,
)

@Serializable
data class TelemetryChunkUploadResponse(
    val success: Boolean,
    val complete: Boolean,
    val receivedChunks: Int,
    val chunkCount: Int,
    val sampleCount: Int? = null,
    val message: String? = null,
)

@Serializable
data class VehicleDto(
    val id: String,
    val make: String,
    val model: String,
    val registrationNumber: String? = null,
    val vehicleType: String = "other",
    val isPrimary: Boolean = false,
    val verificationStatus: String = "pending",
    val sourcePlatform: String? = null,
    val createdAt: String? = null,
)

@Serializable
data class VehicleUpsertRequest(
    val id: String,
    val make: String,
    val model: String,
    val registrationNumber: String? = null,
    val vehicleType: String = "other",
    val isPrimary: Boolean = false,
)

@Serializable
data class LiveTelemetryFrame(
    val tripId: String,
    val sequenceNumber: Long,
    val timestampMs: Long,
    val latitude: Double?,
    val longitude: Double?,
    val speedKmh: Double,
    val bearing: Double?,
    val gpsAccuracy: Double?,
    val gpsQuality: Double,
    val longAcc: Double,
    val latAcc: Double,
    val verticalAcc: Double,
    val jerkLong: Double,
    val jerkLat: Double,
    val safetyEstimate: Int,
    val eventCount: Int,
    val telemetryQuality: Double,
    val sensorHz: Double,
    val jitterMs: Double,
    val roadZoneType: String = "UNKNOWN",
    val roadName: String? = null,
    val speedLimitKmh: Double? = null,
    val roadContextConfidence: Double = 0.0,
    val recognizedActivity: String = "UNKNOWN",
    val activityConfidence: Int = 0,
    val transportMode: String = "UNKNOWN",
)

@Serializable
data class RoadContextResponse(
    val zoneType: String = "UNKNOWN",
    val roadName: String? = null,
    val placeId: String? = null,
    val jurisdiction: String? = null,
    val speedLimitKmh: Double? = null,
    val speedLimitTrusted: Boolean = false,
    val roadProof: String? = null,
    val confidence: Double = 0.0,
    val source: String = "NONE",
    val snappedLatitude: Double? = null,
    val snappedLongitude: Double? = null,
    val providerAvailable: Boolean = false,
    val roadMatched: Boolean = false,
)

@Serializable
data class RoadContextRequest(
    val latitude: Double,
    val longitude: Double,
    val previousLatitude: Double? = null,
    val previousLongitude: Double? = null,
    val accuracyM: Double? = null,
    val speedKmh: Double? = null,
    val bearing: Double? = null,
)

@Serializable
data class SyncAckRequest(val tripIds: List<String>)

@Serializable
data class XpBreakdownDto(
    val code: String,
    val points: Int,
    val reason: String,
)

@Serializable
data class UploadResponse(
    val success: Boolean,
    val status: String? = null,
    val message: String? = null,
    val authoritativeXp: Int? = null,
    val authoritativePoints: Int? = null,
    val authoritativeSafetyScore: Int? = null,
    val authoritativeDistanceM: Double? = null,
    val authoritativeDurationMs: Long? = null,
    val engineVersion: String? = null,
    val eligible: Boolean? = null,
    val eligibilityReason: String? = null,
    val reasonCodes: List<String> = emptyList(),
    val breakdown: List<XpBreakdownDto> = emptyList(),
    val totalXp: Int? = null,
    val currentLevel: Int? = null,
    val currentLevelStartingXp: Int? = null,
    val nextLevelRequiredXp: Int? = null,
    val progressPercent: Double? = null,
    val xpRemaining: Int? = null,
    val dailyCapRemaining: Int? = null,
)

@Serializable
data class HealthResponse(
    val status: String,
    val database: String,
    val version: String,
    val authReady: Boolean? = null,
)

@Serializable
data class RemoteConfigResponse(
    val version: Int,
    val fetchedAt: String,
    val config: Map<String, JsonElement>,
)


@Serializable
data class AccountMeResponse(
    val account: AccountIdentityResponse,
    val website: WebsiteConnectionResponse,
    val checkedAt: String,
)

@Serializable
data class AccountIdentityResponse(
    val id: String,
    val name: String? = null,
    val email: String? = null,
    val accountType: String,
    val status: String,
    val createdAt: String? = null,
)

@Serializable
data class WebsiteConnectionResponse(
    val linked: Boolean,
    val linkedAt: String? = null,
    val importedVehicleCount: Int = 0,
)

@Serializable
data class AppClientStatusRequest(
    val appVersion: String,
    val versionCode: Int,
    val distributionChannel: String,
)

@Serializable
data class AppClientStatusResponse(
    val recorded: Boolean,
    val platform: String,
    val appVersion: String,
    val versionCode: Int,
    val distributionChannel: String,
    val lastSeenAt: String,
)

@Serializable
data class ServerTripDto(
    val id: String,
    @SerialName("started_at") val startedAt: String,
    @SerialName("ended_at") val endedAt: String? = null,
    @SerialName("distance_m") val distanceM: JsonElement? = null,
    @SerialName("duration_ms") val durationMs: JsonElement? = null,
    @SerialName("avg_speed_kmh") val avgSpeedKmh: JsonElement? = null,
    @SerialName("max_speed_kmh") val maxSpeedKmh: JsonElement? = null,
    @SerialName("gps_quality") val gpsQuality: JsonElement? = null,
    @SerialName("sensor_quality") val sensorQuality: JsonElement? = null,
    @SerialName("safety_score") val safetyScore: JsonElement? = null,
    val xp: JsonElement? = null,
    @SerialName("reward_points") val rewardPoints: JsonElement? = null,
    val status: String,
    @SerialName("eligibility_reason") val eligibilityReason: String? = null,
    @SerialName("telemetry_quality") val telemetryQuality: JsonElement? = null,
    @SerialName("anti_gaming_flags_json") val antiGamingFlagsJson: String? = null,
    @SerialName("engine_version") val engineVersion: String? = null,
    @SerialName("trip_classification") val tripClassification: String? = null,
    @SerialName("road_zone_type") val roadZoneType: String? = null,
    @SerialName("road_name") val roadName: String? = null,
    @SerialName("road_place_id") val roadPlaceId: String? = null,
    @SerialName("road_speed_limit_kmh") val roadSpeedLimitKmh: JsonElement? = null,
    @SerialName("road_context_confidence") val roadContextConfidence: JsonElement? = null,
    @SerialName("road_context_source") val roadContextSource: String? = null,
    @SerialName("zone_profile_json") val zoneProfileJson: String? = null,
    @SerialName("mobility_mode") val mobilityMode: String? = null,
    @SerialName("mobility_confidence") val mobilityConfidence: JsonElement? = null,
    @SerialName("mobility_reason") val mobilityReason: String? = null,
    @SerialName("road_match_ratio") val roadMatchRatio: JsonElement? = null,
    @SerialName("telemetry_available") val telemetryAvailable: Boolean = false,
)

interface CloudApi {
    @GET("../health")
    suspend fun checkHealth(): Response<HealthResponse>

    @GET("config")
    suspend fun getRemoteConfig(@Header("Authorization") authorization: String): Response<RemoteConfigResponse>

    @GET("account/me")
    suspend fun getAccountMe(@Header("Authorization") authorization: String): Response<AccountMeResponse>

    @POST("account/app-status")
    suspend fun updateAppClientStatus(
        @Header("Authorization") authorization: String,
        @Body request: AppClientStatusRequest,
    ): Response<AppClientStatusResponse>

    @POST("auth/session")
    suspend fun createSession(@Body request: AuthRequest): Response<AuthResponse>

    @POST("auth/refresh")
    suspend fun refreshSession(@Body request: RefreshSessionRequest): Response<AuthResponse>

    @POST("auth/logout")
    suspend fun revokeSession(@Body request: RefreshSessionRequest): Response<UploadResponse>

    @POST("trips")
    suspend fun createTrip(@Body request: TripUploadRequest): Response<UploadResponse>

    @POST("trips/{tripId}/events")
    suspend fun uploadEvents(
        @Path("tripId") tripId: String,
        @Body events: List<EventUpload>,
    ): Response<UploadResponse>

    @POST("trips/{tripId}/telemetry")
    suspend fun uploadTelemetry(
        @Path("tripId") tripId: String,
        @Body telemetry: TelemetryUploadRequest,
    ): Response<UploadResponse>

    @POST("trips/{tripId}/telemetry/chunks")
    suspend fun uploadTelemetryChunk(
        @Path("tripId") tripId: String,
        @Body telemetry: TelemetryChunkUploadRequest,
    ): Response<TelemetryChunkUploadResponse>

    @GET("vehicles")
    suspend fun listVehicles(): Response<List<VehicleDto>>

    @POST("vehicles")
    suspend fun upsertVehicle(@Body vehicle: VehicleUpsertRequest): Response<VehicleDto>

    @POST("trips/{tripId}/complete")
    suspend fun completeTrip(@Path("tripId") tripId: String): Response<UploadResponse>

    @POST("trips/{tripId}/reverify")
    suspend fun reverifyRejectedTrip(@Path("tripId") tripId: String): Response<UploadResponse>

    @GET("trips/{tripId}")
    suspend fun getTripDetails(@Path("tripId") tripId: String): Response<ServerTripDto>

    @GET("trips")
    suspend fun listTrips(@Query("limit") limit: Int, @Query("offset") offset: Int): Response<List<ServerTripDto>>

    @POST("road/context")
    suspend fun getRoadContext(@Body request: RoadContextRequest): Response<RoadContextResponse>

    @POST("sync/ack")
    suspend fun acknowledgeSync(@Body request: SyncAckRequest): Response<UploadResponse>
}
