package com.credisafe.mobile

import com.credisafe.mobile.data.tripSyncLabel
import org.junit.Assert.assertEquals
import org.junit.Test

class TripSyncPresentationTest {
    @Test
    fun failedDoesNotClaimThatARetryIsStillRunning() {
        assertEquals("SYNC FAILED", tripSyncLabel("FAILED"))
    }

    @Test
    fun pendingAndRunningHaveDistinctLabels() {
        assertEquals("SYNC PENDING", tripSyncLabel("PENDING"))
        assertEquals("SYNCING", tripSyncLabel("SYNCING"))
    }

    @Test
    fun legacyCompatibilityFailureIsShownAsBlocked() {
        assertEquals("SYNC BLOCKED", tripSyncLabel("BLOCKED"))
    }
}
