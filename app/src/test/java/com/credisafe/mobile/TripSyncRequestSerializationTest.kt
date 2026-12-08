package com.credisafe.mobile

import com.credisafe.mobile.data.api.TripUploadRequest
import kotlinx.serialization.encodeToString
import com.credisafe.mobile.data.tripSyncApiJson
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

        // Match the production Retrofit converter. API contract defaults are
        // explicit, while the separate sensor-sample serializer stays compact.
        val payload = tripSyncApiJson.encodeToString(request)

        assertTrue(
            "tripClassification must be explicitly present or the backend defaults it to SUSPICIOUS",
            payload.contains("\\"tripClassification\\":\\"ELIGIBLE\\""),
        )
    }
}
