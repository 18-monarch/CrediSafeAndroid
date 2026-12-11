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
        private const val MAX_RETRY_ATTEMPTS = 8

        fun enqueue(context: Context) {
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

            WorkManager.getInstance(context).enqueueUniqueWork(
                "credisafe_trip_sync",
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                request,
            )
        }
    }
}
