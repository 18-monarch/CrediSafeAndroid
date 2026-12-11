package com.credisafe.mobile.data

import com.credisafe.mobile.data.api.ServerTripDto
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.OffsetDateTime

private fun kotlinx.serialization.json.JsonElement?.asDoubleOr(default: Double): Double =
    runCatching {
        val raw = this?.jsonPrimitive?.contentOrNull
        raw?.toDoubleOrNull() ?: default
    }.getOrDefault(default)

private fun kotlinx.serialization.json.JsonElement?.asIntOrNull(): Int? =
    runCatching {
        val raw = this?.jsonPrimitive?.contentOrNull ?: return@runCatching null
        raw.toIntOrNull() ?: raw.toDoubleOrNull()?.toInt()
    }.getOrNull()

private fun parseServerTimestamp(value: String?): Long? {
    if (value.isNullOrBlank()) return null
    return runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(value).toInstant().toEpochMilli() }.getOrNull()
}

/** Maps the authenticated server snapshot; raw telemetry stays server-side. */
internal fun ServerTripDto.toTripRecord(): TripRecord? {
    val started = parseServerTimestamp(startedAt) ?: return null
    val normalizedStatus = status.uppercase()
    val cloudState = when {
        normalizedStatus == "COMPLETED" && telemetryAvailable -> "SERVER_PENDING"
        normalizedStatus == "COMPLETED" -> "BLOCKED"
        else -> "SYNCED"
    }
    val syncMessage = when (cloudState) {
        "SERVER_PENDING" -> "Journey evidence is stored in your CrediSafe account and is waiting for server verification."
        "BLOCKED" -> "Journey details reached the server, but its GPS and sensor evidence did not finish uploading. A server-only retry cannot recreate missing evidence."
        else -> null
    }

    return TripRecord(
        id = id,
        startedAt = started,
        endedAt = parseServerTimestamp(endedAt),
        distanceM = distanceM.asDoubleOr(0.0),
        durationMs = durationMs.asDoubleOr(0.0).toLong(),
        avgSpeedKmh = avgSpeedKmh.asDoubleOr(0.0),
        maxSpeedKmh = maxSpeedKmh.asDoubleOr(0.0),
        gpsQuality = gpsQuality.asDoubleOr(0.0),
        sensorQuality = sensorQuality.asDoubleOr(0.0),
        safetyScore = safetyScore.asIntOrNull(),
        xp = xp.asIntOrNull(),
        rewardPoints = rewardPoints.asIntOrNull(),
        status = normalizedStatus,
        eligibilityReason = eligibilityReason,
        telemetryQuality = telemetryQuality.asDoubleOr(0.0),
        antiGamingFlagsJson = antiGamingFlagsJson ?: "[]",
        engineVersion = engineVersion,
        tripClassification = tripClassification?.uppercase() ?: "UNKNOWN",
        roadZoneType = roadZoneType ?: "UNKNOWN",
        roadName = roadName,
        roadPlaceId = roadPlaceId,
        roadSpeedLimitKmh = roadSpeedLimitKmh?.asDoubleOr(0.0),
        roadContextConfidence = roadContextConfidence.asDoubleOr(0.0),
        roadContextSource = roadContextSource ?: "NONE",
        zoneProfileJson = zoneProfileJson ?: "{}",
        mobilityMode = mobilityMode ?: "UNKNOWN",
        mobilityConfidence = mobilityConfidence.asIntOrNull() ?: 0,
        mobilityReason = mobilityReason,
        roadMatchRatio = roadMatchRatio.asDoubleOr(0.0),
        syncStatus = cloudState,
        lastSyncError = syncMessage,
    )
}
