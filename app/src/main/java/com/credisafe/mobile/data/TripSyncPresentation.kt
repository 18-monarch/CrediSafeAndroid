package com.credisafe.mobile.data

/**
 * User-facing label for the local upload lifecycle.
 *
 * FAILED means the last attempt failed; it does not imply that WorkManager
 * still has a retry scheduled. BLOCKED is reserved for non-recoverable
 * compatibility problems that require a newer app and a new journey.
 */
internal fun tripSyncLabel(syncStatus: String): String = when (syncStatus.uppercase()) {
    "PENDING" -> "SYNC PENDING"
    "SYNCING" -> "SYNCING"
    "FAILED" -> "SYNC FAILED"
    "SERVER_PENDING" -> "VERIFYING ON SERVER"
    "SERVER_RETRY" -> "SERVER RETRY REQUIRED"
    "BLOCKED" -> "SYNC BLOCKED"
    "SYNCED" -> "SYNCED"
    "SKIPPED" -> "NOT SYNCED"
    else -> "SYNC STATUS UNKNOWN"
}
