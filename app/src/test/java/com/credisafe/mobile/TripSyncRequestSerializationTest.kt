package com.credisafe.mobile

import com.credisafe.mobile.data.api.TripUploadRequest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertTrue
import org.junit.Test

class TripSyncRequestSerializationTest {
    @Test
    fun eligibleClassificationIsAlwaysIncludedInTheUploadPayload() {
        val request = TripUploadRequest(
            tripId = "00000000-0000-0000-0000-000000000001",
            startedAt = 1_000L,
            endedAt = 121_000L,
            distanceM = 750.0,
            durationMs = 120_000L,
            safetyScore = 95,
            xp = 20,
            rewardPoints = 10,
            telemetryQuality = 0.95,
            antiGamingFlags = emptyList(),
            tripClassification = "ELIGIBLE",
            events = emptyList(),
        )

        // Match the production Retrofit converter configuration: defaults are
        // not globally encoded, so the required contract field must serialize
        // even when it equals the old model's former default.
        val payload = Json { ignoreUnknownKeys = true }.encodeToString(request)

        assertTrue(
            "tripClassification must be explicitly present or the backend defaults it to SUSPICIOUS",
            payload.contains("\\"tripClassification\\":\\"ELIGIBLE\\""),
        )
    }
}
