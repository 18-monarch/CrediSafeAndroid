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
        val result = manager.syncPendingTrips()
        
        return if (result.isSuccess) {
            Result.success()
        } else if (runAttemptCount < MAX_RETRY_ATTEMPTS) {
            Result.retry()
        } else {
            // Pending rows remain in local storage and a later app/network
            // trigger can enqueue a fresh synchronization attempt.
            Result.failure()
        }
    }

    companion object {
        private const val MAX_RETRY_ATTEMPTS = 5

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
                ExistingWorkPolicy.KEEP,
                request,
            )
        }
    }
}
