package com.credisafe.mobile.service

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.credisafe.mobile.data.AuthManager
import com.credisafe.mobile.data.CrediSafeDb
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException

/**
 * Low-frequency safety net for a one-time sync chain that ended after transient
 * failures. It performs no upload itself; it only re-arms the normal, serialized
 * sync worker. The actual worker still owns chunk upload and server verification.
 */
class SyncRecoveryWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        return try {
            val auth = AuthManager(applicationContext)
            val userId = auth.getUserId()
                ?.takeIf { it.isNotBlank() && auth.hasSessionMaterial() }
                ?: return Result.success()

            // The backstop is intentionally local-only until work is actually needed.
            if (!CrediSafeDb(applicationContext).hasRetryableSyncTrips(userId)) {
                return Result.success()
            }

            SyncWorker.enqueueForRecovery(applicationContext)
            Result.success()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Keep the periodic backstop alive if SQLite or WorkManager is temporarily unavailable.
            Result.retry()
        }
    }

    companion object {
        internal const val UNIQUE_WORK_NAME = "credisafe_trip_sync_recovery"
        internal const val RECOVERY_INTERVAL_HOURS = 6L

        fun ensureScheduled(context: Context) {
            val appContext = context.applicationContext
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = PeriodicWorkRequestBuilder<SyncRecoveryWorker>(
                RECOVERY_INTERVAL_HOURS,
                TimeUnit.HOURS,
            )
                .setConstraints(constraints)
                .addTag("trip_sync_recovery")
                .build()

            WorkManager.getInstance(appContext).enqueueUniquePeriodicWork(
                UNIQUE_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request,
            )
        }
    }
}
