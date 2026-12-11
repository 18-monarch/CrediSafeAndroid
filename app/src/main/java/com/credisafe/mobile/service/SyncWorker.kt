package com.credisafe.mobile.service

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.CoroutineWorker
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkRequest
import androidx.work.WorkerParameters
import com.credisafe.mobile.data.AuthManager
import com.credisafe.mobile.data.TripSyncManager
import java.util.concurrent.TimeUnit

class SyncWorker(
    context: Context,
    params: WorkerParameters
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val manager = TripSyncManager(applicationContext)
        val localUpload = manager.syncPendingTrips()
        val historyRestore = manager.restoreServerHistory()
        val cloudFinalization = manager.finalizeRestoredTrips()

        // Refresh Home, Trips, Rewards and Profile after every reconciliation pass.
        TripSession.notifySyncFinished()

        val failure = listOf(localUpload, historyRestore, cloudFinalization)
            .firstOrNull { it.isFailure }
        if (failure == null) return Result.success()

        val reason = failure.exceptionOrNull()?.message.orEmpty()
        if (
            reason.contains("Sign in", ignoreCase = true) ||
            reason.contains("session expired", ignoreCase = true)
        ) {
            // Authentication needs user action. A successful login enqueues a
            // new worker; don't keep a permanently unauthenticated retry alive.
            return Result.failure()
        }

        // Transient server failures and partial batches stay retryable for a
        // bounded window. SQLite keeps FAILED rows for the next app/network trigger.
        return if (runAttemptCount < MAX_RETRY_ATTEMPTS) {
            Result.retry()
        } else {
            Result.failure()
        }
    }

    companion object {
        internal const val UNIQUE_WORK_NAME = "credisafe_trip_sync"
        private const val MAX_RETRY_ATTEMPTS = 8

        /** Opportunistic lifecycle trigger: keep an already-running sync as the single owner. */
        fun enqueue(context: Context) {
            enqueue(context, ExistingWorkPolicy.KEEP)
        }

        /** A newly completed trip must get a turn after the current batch finishes. */
        fun enqueueForCompletedTrip(context: Context) {
            enqueue(context, ExistingWorkPolicy.APPEND_OR_REPLACE)
        }

        /** A new authenticated session must not inherit a stale failed chain. */
        fun enqueueAfterLogin(context: Context) {
            enqueue(context, ExistingWorkPolicy.REPLACE)
        }

        /** An explicit user retry starts a fresh attempt immediately. */
        fun enqueueForManualRetry(context: Context) {
            enqueue(context, ExistingWorkPolicy.REPLACE)
        }

        /** The six-hour backstop restarts terminal work without cancelling an active sync. */
        fun enqueueForRecovery(context: Context) {
            enqueue(context, ExistingWorkPolicy.KEEP)
        }

        private fun enqueue(context: Context, policy: ExistingWorkPolicy) {
            val appContext = context.applicationContext
            val workManager = WorkManager.getInstance(appContext)

            if (AuthManager(appContext).hasSessionMaterial()) {
                SyncRecoveryWorker.ensureScheduled(appContext)
            }

            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    WorkRequest.MIN_BACKOFF_MILLIS,
                    TimeUnit.MILLISECONDS
                )
                .addTag("trip_sync")
                .build()

            workManager.enqueueUniqueWork(UNIQUE_WORK_NAME, policy, request)
        }
    }
}
