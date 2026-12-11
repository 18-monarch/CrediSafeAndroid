package com.credisafe.mobile

import com.credisafe.mobile.data.api.ServerTripDto
import com.credisafe.mobile.data.toTripRecord
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerTripMapperTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun completedCloudTripWithTelemetryRestoresAsServerPendingWithoutEstimatedAwards() {
        val dto = json.decodeFromString<ServerTripDto>(
            """
            {
              "id":"b143c0c1-231f-4b6e-b53d-91c7b2465dd6",
              "started_at":"2026-12-11T01:58:16.740Z",
              "ended_at":"2026-12-11T02:06:40.958Z",
              "distance_m":4795.0938,
              "duration_ms":"504218",
              "avg_speed_kmh":35.4,
              "max_speed_kmh":66.8,
              "gps_quality":0.94,
              "sensor_quality":0.98,
              "safety_score":100,
              "xp":null,
              "reward_points":null,
              "status":"COMPLETED",
              "trip_classification":"ELIGIBLE",
              "telemetry_available":true,
              "engine_version":"XP_RULESET_V1"
            }
            """.trimIndent(),
        )
        val trip = dto.toTripRecord()
        assertNotNull(trip)
        assertEquals(4_795.0938, trip!!.distanceM, 0.0001)
        assertEquals(504_218L, trip.durationMs)
        assertEquals("COMPLETED", trip.status)
        assertEquals("SERVER_PENDING", trip.syncStatus)
        assertNull(trip.xp)
        assertNull(trip.rewardPoints)
        assertTrue(trip.lastSyncError!!.contains("server verification"))
    }

    @Test
    fun validatedCloudTripRestoresAuthoritativeXpAndRewards() {
        val dto = json.decodeFromString<ServerTripDto>(
            """
            {
              "id":"94517b70-000b-4ed4-84f9-fb3314708b4a",
              "started_at":"2026-12-08T11:07:33.827Z",
              "ended_at":"2026-12-08T11:14:16.826Z",
              "distance_m":1962.1,
              "duration_ms":"402999",
              "safety_score":100,
              "xp":21,
              "reward_points":10,
              "status":"VALIDATED",
              "trip_classification":"ELIGIBLE",
              "telemetry_available":true,
              "engine_version":"SAFETY_RULESET_V2_PILOT|GPS_METRICS_RULESET_V2|XP_RULESET_V1"
            }
            """.trimIndent(),
        )
        val trip = dto.toTripRecord()
        assertNotNull(trip)
        assertEquals("SYNCED", trip!!.syncStatus)
        assertTrue(trip.isAuthoritative)
        assertEquals(21, trip.xp)
        assertEquals(10, trip.rewardPoints)
    }

    @Test
    fun completedCloudTripWithoutEvidenceIsBlockedUnlessLocalEvidenceCanResume() {
        val dto = json.decodeFromString<ServerTripDto>(
            """
            {
              "id":"00000000-0000-0000-0000-000000000002",
              "started_at":"2026-12-08T11:29:25.780Z",
              "distance_m":4852.9,
              "duration_ms":"664786",
              "status":"COMPLETED",
              "telemetry_available":false
            }
            """.trimIndent(),
        )
        val trip = dto.toTripRecord()
        assertNotNull(trip)
        assertEquals("BLOCKED", trip!!.syncStatus)
        assertTrue(trip.lastSyncError!!.contains("did not finish uploading"))
    }
}
