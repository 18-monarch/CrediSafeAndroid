package com.credisafe.mobile.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.credisafe.mobile.domain.XpItem
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

data class Vehicle(
    val id: String,
    val make: String,
    val model: String,
    val registrationNumber: String? = null,
    val vehicleType: String = "other",
    val isPrimary: Boolean = false,
)

data class VerifiedProgress(
    val totalXp: Int = 0,
    val totalPoints: Int = 0,
    val verifiedTrips: Int = 0,
    val bestSafetyScore: Int? = null,
)

class CrediSafeDb(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    // Ready for SQLCipher: swap to net.sqlcipher.database.SQLiteDatabase when needed
    // private val database: SQLiteDatabase get() = getWritableDatabase(PASS_PHRASE)

    init {
        setWriteAheadLoggingEnabled(true)
    }

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.setForeignKeyConstraintsEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
        createCoreTables(db)
        createIdentityAndLedgerTables(db)
        addIndexes(db)
        addTripIntelligenceIndexes(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            safeAdd(db, "trips", "xp_breakdown_json", "TEXT")
            safeAdd(db, "trips", "eligibility_reason", "TEXT")
        }
        if (oldVersion < 3) {
            safeAdd(db, "trips", "telemetry_quality", "REAL NOT NULL DEFAULT 0")
            safeAdd(db, "trips", "anti_gaming_flags_json", "TEXT NOT NULL DEFAULT '[]'")
            safeAdd(db, "sensor_samples", "vertical_acc", "REAL")
            safeAdd(db, "sensor_samples", "jerk_long", "REAL")
            safeAdd(db, "sensor_samples", "jerk_lat", "REAL")
            safeAdd(db, "driving_events", "detail", "TEXT")
            addIndexes(db)
        }
        if (oldVersion < 4) {
            safeAdd(db, "trips", "sync_status", "TEXT NOT NULL DEFAULT 'PENDING'")
            safeAdd(db, "trips", "last_sync_at", "INTEGER")
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_trips_sync ON trips(sync_status)")
        }
        if (oldVersion < 5) {
            safeAdd(db, "trips", "engine_version", "TEXT")
        }
        if (oldVersion < 6) {
            createIdentityAndLedgerTables(db)
            safeAdd(db, "trips", "user_id", "TEXT")
            safeAdd(db, "trips", "vehicle_id", "TEXT")
        }
        if (oldVersion < 7) {
            createIdentityAndLedgerTables(db)
            safeAdd(db, "trips", "trip_classification", "TEXT NOT NULL DEFAULT 'ELIGIBLE'")
            safeAdd(db, "trips", "discard_after_ms", "INTEGER")
            safeAdd(db, "trips", "road_zone_type", "TEXT NOT NULL DEFAULT 'UNKNOWN'")
            safeAdd(db, "trips", "road_name", "TEXT")
            safeAdd(db, "trips", "road_place_id", "TEXT")
            safeAdd(db, "trips", "road_speed_limit_kmh", "REAL")
            safeAdd(db, "trips", "road_context_confidence", "REAL NOT NULL DEFAULT 0")
            safeAdd(db, "trips", "road_context_source", "TEXT NOT NULL DEFAULT 'NONE'")
        }
        if (oldVersion < 8) {
            safeAdd(db, "trips", "zone_profile_json", "TEXT NOT NULL DEFAULT '{}'")
            safeAdd(db, "trips", "mobility_mode", "TEXT NOT NULL DEFAULT 'UNKNOWN'")
            safeAdd(db, "trips", "mobility_confidence", "INTEGER NOT NULL DEFAULT 0")
            safeAdd(db, "trips", "mobility_reason", "TEXT")
            safeAdd(db, "trips", "road_match_ratio", "REAL NOT NULL DEFAULT 0")
        }
        if (oldVersion < 9) {
            safeAdd(db, "sensor_samples", "location_timestamp_ms", "INTEGER")
        }
        if (oldVersion < 10) {
            safeAdd(db, "trips", "last_sync_error", "TEXT")
        }
        if (oldVersion < 11) {
            safeAdd(db, "vehicles", "registration_number", "TEXT")
            safeAdd(db, "vehicles", "vehicle_type", "TEXT NOT NULL DEFAULT 'other'")
            safeAdd(db, "vehicles", "is_primary", "INTEGER NOT NULL DEFAULT 0")
        }
        addTripIntelligenceIndexes(db)
    }

    private fun createCoreTables(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE trips(
                id TEXT PRIMARY KEY,
                started_at INTEGER NOT NULL,
                ended_at INTEGER,
                distance_m REAL NOT NULL DEFAULT 0,
                duration_ms INTEGER NOT NULL DEFAULT 0,
                avg_speed_kmh REAL NOT NULL DEFAULT 0,
                max_speed_kmh REAL NOT NULL DEFAULT 0,
                gps_quality REAL NOT NULL DEFAULT 0,
                sensor_quality REAL NOT NULL DEFAULT 0,
                safety_score INTEGER,
                xp INTEGER,
                reward_points INTEGER,
                status TEXT NOT NULL,
                client_trip_id TEXT UNIQUE NOT NULL,
                xp_breakdown_json TEXT,
                eligibility_reason TEXT,
                telemetry_quality REAL NOT NULL DEFAULT 0,
                anti_gaming_flags_json TEXT NOT NULL DEFAULT '[]',
                engine_version TEXT,
                sync_status TEXT NOT NULL DEFAULT 'PENDING',
                last_sync_at INTEGER,
                last_sync_error TEXT,
                user_id TEXT,
                vehicle_id TEXT,
                trip_classification TEXT NOT NULL DEFAULT 'ELIGIBLE',
                discard_after_ms INTEGER,
                road_zone_type TEXT NOT NULL DEFAULT 'UNKNOWN',
                road_name TEXT,
                road_place_id TEXT,
                road_speed_limit_kmh REAL,
                road_context_confidence REAL NOT NULL DEFAULT 0,
                road_context_source TEXT NOT NULL DEFAULT 'NONE',
                zone_profile_json TEXT NOT NULL DEFAULT '{}',
                mobility_mode TEXT NOT NULL DEFAULT 'UNKNOWN',
                mobility_confidence INTEGER NOT NULL DEFAULT 0,
                mobility_reason TEXT,
                road_match_ratio REAL NOT NULL DEFAULT 0
            )
            """.trimIndent(),
        )

        db.execSQL(
            """
            CREATE TABLE driving_events(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trip_id TEXT NOT NULL,
                timestamp_ms INTEGER NOT NULL,
                type TEXT NOT NULL,
                severity TEXT NOT NULL,
                confidence REAL NOT NULL,
                speed_kmh REAL NOT NULL DEFAULT 0,
                long_acc REAL NOT NULL DEFAULT 0,
                lat_acc REAL NOT NULL DEFAULT 0,
                detail TEXT,
                FOREIGN KEY(trip_id) REFERENCES trips(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )

        db.execSQL(
            """
            CREATE TABLE sensor_samples(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trip_id TEXT NOT NULL,
                timestamp_ms INTEGER NOT NULL,
                latitude REAL,
                longitude REAL,
                accuracy_m REAL,
                speed_kmh REAL,
                bearing_deg REAL,
                ax REAL,
                ay REAL,
                az REAL,
                gx REAL,
                gy REAL,
                gz REAL,
                lax REAL,
                lay REAL,
                laz REAL,
                rx REAL,
                ry REAL,
                rz REAL,
                rw REAL,
                long_acc REAL,
                lat_acc REAL,
                vertical_acc REAL,
                jerk_long REAL,
                jerk_lat REAL,
                location_timestamp_ms INTEGER,
                FOREIGN KEY(trip_id) REFERENCES trips(id) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
    }

    private fun createIdentityAndLedgerTables(db: SQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT, email TEXT, total_xp INTEGER DEFAULT 0, total_points INTEGER DEFAULT 0)"
        )
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS vehicles(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, make TEXT, model TEXT, registration_number TEXT, vehicle_type TEXT NOT NULL DEFAULT 'other', is_primary INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(user_id) REFERENCES users(id))"
        )
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS xp_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id TEXT, category TEXT, points INTEGER, reason TEXT, engine_version TEXT, created_at INTEGER)"
        )
        try {
            db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_xp_trip_category ON xp_ledger(trip_id, category)")
        } catch (_: Exception) {
            // Preserve an existing pilot database even if legacy duplicate ledger rows exist.
            db.execSQL("CREATE INDEX IF NOT EXISTS idx_xp_trip_category_nonunique ON xp_ledger(trip_id, category)")
        }
    }

    private fun addTripIntelligenceIndexes(db: SQLiteDatabase) {
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_trips_classification ON trips(trip_classification)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_trips_discard_after ON trips(discard_after_ms)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_trips_mobility ON trips(mobility_mode)")
    }

    private fun addIndexes(db: SQLiteDatabase) {
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_trips_started ON trips(started_at DESC)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_sensor_trip_time ON sensor_samples(trip_id, timestamp_ms)")
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_events_trip_time ON driving_events(trip_id, timestamp_ms)")
    }

    private fun safeAdd(db: SQLiteDatabase, table: String, column: String, type: String) {
        try {
            db.execSQL("ALTER TABLE $table ADD COLUMN $column $type")
        } catch (_: Exception) {
            // Already present; migration remains idempotent.
        }
    }

    fun markAbandonedRecordingTrips(userId: String?) {
        if (userId.isNullOrBlank()) {
            markInterruptedWhere("status='RECORDING' AND user_id IS NULL", emptyArray())
        } else {
            markInterruptedWhere("status='RECORDING' AND user_id=?", arrayOf<String?>(userId))
        }
    }

    fun markInterruptedTrip(tripId: String) {
        markInterruptedWhere("status='RECORDING' AND id=?", arrayOf<String?>(tripId))
    }

    private fun markInterruptedWhere(selection: String, args: Array<String?>) {
        val now = System.currentTimeMillis()
        val statement = writableDatabase.compileStatement(
            """
            UPDATE trips SET
                ended_at=?,
                duration_ms=MAX(0, ? - started_at),
                status='INTERRUPTED',
                sync_status='SKIPPED',
                safety_score=NULL,
                xp=0,
                reward_points=0,
                trip_classification='SUSPICIOUS',
                discard_after_ms=NULL,
                eligibility_reason=?,
                anti_gaming_flags_json='["interrupted_session"]',
                xp_breakdown_json=?
            WHERE $selection
            """.trimIndent()
        )
        statement.bindLong(1, now)
        statement.bindLong(2, now)
        statement.bindString(3, "Journey recording was interrupted before it could be validated. No XP or rewards were issued.")
        statement.bindString(4, """{"version":"INTERRUPTED_NO_REWARD_V1","eligible":false,"rewardEligible":false,"total":0,"rewardPoints":0}""")
        args.forEachIndexed { index, value ->
            if (value == null) statement.bindNull(index + 5) else statement.bindString(index + 5, value)
        }
        statement.executeUpdateDelete()
        statement.close()
    }

    fun createTrip(userId: String?, vehicleId: String?): String {
        val id = UUID.randomUUID().toString()
        writableDatabase.execSQL(
            "INSERT INTO trips(id,started_at,status,client_trip_id,user_id,vehicle_id) VALUES(?,?,?,?,?,?)",
            arrayOf<Any?>(id, System.currentTimeMillis(), "RECORDING", id, userId, vehicleId),
        )
        return id
    }

    fun insertEvent(e: DrivingEvent) {
        writableDatabase.execSQL(
            """
            INSERT INTO driving_events(
                trip_id,timestamp_ms,type,severity,confidence,
                speed_kmh,long_acc,lat_acc,detail
            ) VALUES(?,?,?,?,?,?,?,?,?)
            """.trimIndent(),
            arrayOf<Any?>(
                e.tripId, e.timestampMs, e.type.name, e.severity.name,
                e.confidence, e.speedKmh, e.longitudinalAccel, e.lateralAccel, e.detail,
            ),
        )
    }

    fun insertEvents(events: List<DrivingEvent>) {
        if (events.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            val stmt = db.compileStatement(
                """
                INSERT INTO driving_events(
                    trip_id,timestamp_ms,type,severity,confidence,
                    speed_kmh,long_acc,lat_acc,detail
                ) VALUES(?,?,?,?,?,?,?,?,?)
                """.trimIndent(),
            )
            events.forEach { e ->
                stmt.clearBindings()
                stmt.bindString(1, e.tripId)
                stmt.bindLong(2, e.timestampMs)
                stmt.bindString(3, e.type.name)
                stmt.bindString(4, e.severity.name)
                stmt.bindDouble(5, e.confidence)
                stmt.bindDouble(6, e.speedKmh)
                stmt.bindDouble(7, e.longitudinalAccel)
                stmt.bindDouble(8, e.lateralAccel)
                if (e.detail == null) stmt.bindNull(9) else stmt.bindString(9, e.detail)
                stmt.executeInsert()
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun insertSample(s: SensorSample) = insertSamples(listOf(s))

    fun insertSamples(samples: List<SensorSample>) {
        if (samples.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            val stmt = db.compileStatement(
                """
                INSERT INTO sensor_samples(
                    trip_id,timestamp_ms,latitude,longitude,accuracy_m,
                    speed_kmh,bearing_deg,ax,ay,az,gx,gy,gz,lax,lay,laz,
                    rx,ry,rz,rw,long_acc,lat_acc,vertical_acc,jerk_long,jerk_lat,location_timestamp_ms
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """.trimIndent(),
            )
            samples.forEach { s ->
                stmt.clearBindings()
                stmt.bindString(1, s.tripId)
                stmt.bindLong(2, s.timestampMs)
                bindDouble(stmt, 3, s.latitude)
                bindDouble(stmt, 4, s.longitude)
                bindDouble(stmt, 5, s.accuracyM)
                bindDouble(stmt, 6, s.speedKmh)
                bindDouble(stmt, 7, s.bearingDeg)
                bindDouble(stmt, 8, s.ax)
                bindDouble(stmt, 9, s.ay)
                bindDouble(stmt, 10, s.az)
                bindDouble(stmt, 11, s.gx)
                bindDouble(stmt, 12, s.gy)
                bindDouble(stmt, 13, s.gz)
                bindDouble(stmt, 14, s.lax)
                bindDouble(stmt, 15, s.lay)
                bindDouble(stmt, 16, s.laz)
                bindDouble(stmt, 17, s.rx)
                bindDouble(stmt, 18, s.ry)
                bindDouble(stmt, 19, s.rz)
                bindDouble(stmt, 20, s.rw)
                bindDouble(stmt, 21, s.longAcc)
                bindDouble(stmt, 22, s.latAcc)
                bindDouble(stmt, 23, s.verticalAcc)
                bindDouble(stmt, 24, s.jerkLong)
                bindDouble(stmt, 25, s.jerkLat)
                if (s.locationTimestampMs == null) stmt.bindNull(26) else stmt.bindLong(26, s.locationTimestampMs)
                stmt.executeInsert()
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun finish(id: String, s: TripSummary, xpItems: List<XpItem> = emptyList()) {
        val db = writableDatabase
        val finalStatus = when (s.tripClassification) {
            "ELIGIBLE" -> "COMPLETED"
            "NOISE" -> "DISCARDED_NOISE"
            "SUSPICIOUS" -> "REVIEW"
            else -> "INELIGIBLE"
        }
        val finalSyncStatus = if (s.tripClassification == "ELIGIBLE") "PENDING" else "SKIPPED"

        db.beginTransaction()
        try {
            db.execSQL(
                """
                UPDATE trips SET
                    ended_at=?,distance_m=?,duration_ms=?,avg_speed_kmh=?,max_speed_kmh=?,
                    gps_quality=?,sensor_quality=?,safety_score=?,xp=?,reward_points=?,
                    status=?,sync_status=?,xp_breakdown_json=?,eligibility_reason=?,
                    telemetry_quality=?,anti_gaming_flags_json=?,engine_version=?,
                    trip_classification=?,discard_after_ms=?,road_zone_type=?,road_name=?,
                    road_place_id=?,road_speed_limit_kmh=?,road_context_confidence=?,road_context_source=?,
                    zone_profile_json=?,mobility_mode=?,mobility_confidence=?,mobility_reason=?,road_match_ratio=?
                WHERE id=?
                """.trimIndent(),
                arrayOf<Any?>(
                    s.endedAt, s.distanceM, s.durationMs, s.avgSpeedKmh, s.maxSpeedKmh,
                    s.gpsQuality, s.sensorQuality, s.safetyScore, s.xp, s.rewardPoints,
                    finalStatus, finalSyncStatus, s.xpBreakdownJson, s.eligibilityReason,
                    s.telemetryQuality, s.antiGamingFlagsJson, s.engineVersion,
                    s.tripClassification, s.discardAfterMs, s.roadZoneType, s.roadName,
                    s.roadPlaceId, s.roadSpeedLimitKmh, s.roadContextConfidence, s.roadContextSource,
                    s.zoneProfileJson, s.mobilityMode, s.mobilityConfidence, s.mobilityReason,
                    s.roadMatchRatio, id,
                ),
            )

            xpItems.filter { it.points != 0 }.forEach { item ->
                db.execSQL(
                    """
                    INSERT OR IGNORE INTO xp_ledger(
                        trip_id, category, points, reason, engine_version, created_at
                    ) VALUES(?,?,?,?,?,?)
                    """.trimIndent(),
                    arrayOf<Any?>(id, item.code, item.points, item.detail, s.engineVersion, System.currentTimeMillis())
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun purgeExpiredDiscardedTrips(nowMs: Long = System.currentTimeMillis()): Int {
        return writableDatabase.delete(
            "trips",
            "status='DISCARDED_NOISE' AND discard_after_ms IS NOT NULL AND discard_after_ms<=?",
            arrayOf(nowMs.toString()),
        )
    }

    fun updateSyncStatus(tripId: String, status: String, errorMessage: String? = null) {
        val safeError = errorMessage
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
            ?.take(400)
            ?.takeIf { it.isNotBlank() }

        writableDatabase.execSQL(
            "UPDATE trips SET sync_status=?, last_sync_at=?, last_sync_error=COALESCE(?, last_sync_error) WHERE id=?",
            arrayOf<Any?>(status, System.currentTimeMillis(), safeError, tripId)
        )
    }

    fun updateAuthoritativeResults(
        tripId: String,
        xp: Int,
        points: Int,
        safetyScore: Int? = null,
    ) {
        if (safetyScore == null) {
            writableDatabase.execSQL(
                "UPDATE trips SET xp=?, reward_points=? WHERE id=?",
                arrayOf<Any?>(xp, points, tripId),
            )
        } else {
            writableDatabase.execSQL(
                "UPDATE trips SET xp=?, reward_points=?, safety_score=? WHERE id=?",
                arrayOf<Any?>(xp, points, safetyScore.coerceIn(0, 100), tripId),
            )
        }
    }

    fun updateAuthoritativeDecision(
        tripId: String,
        xp: Int,
        points: Int,
        safetyScore: Int?,
        status: String,
        eligibilityReason: String?,
        breakdownJson: String?,
        distanceM: Double? = null,
        durationMs: Long? = null,
    ) {
        writableDatabase.execSQL(
            """
            UPDATE trips SET
                xp=?, reward_points=?, safety_score=?,
                status=?, eligibility_reason=?, xp_breakdown_json=?,
                distance_m=COALESCE(?, distance_m), duration_ms=COALESCE(?, duration_ms),
                sync_status='SYNCED', last_sync_at=?, last_sync_error=NULL
            WHERE id=?
            """.trimIndent(),
            arrayOf<Any?>(xp, points, safetyScore?.coerceIn(0, 100), status, eligibilityReason, breakdownJson, distanceM, durationMs, System.currentTimeMillis(), tripId),
        )
    }

    fun getPendingTrips(userId: String): List<TripRecord> {
        val out = mutableListOf<TripRecord>()
        readableDatabase.query(
            "trips", null,
            "sync_status IN ('PENDING', 'FAILED', 'SYNCING') AND status='COMPLETED' AND trip_classification='ELIGIBLE' AND user_id=?",
            arrayOf(userId), null, null, "started_at ASC"
        ).use { c ->
            while (c.moveToNext()) {
                out += mapTripRecord(c)
            }
        }
        return out
    }

    private fun mapTripRecord(c: android.database.Cursor): TripRecord {
        fun i(n: String) = c.getColumnIndexOrThrow(n)
        return TripRecord(
            id = c.getString(i("id")),
            startedAt = c.getLong(i("started_at")),
            endedAt = if (c.isNull(i("ended_at"))) null else c.getLong(i("ended_at")),
            distanceM = c.getDouble(i("distance_m")),
            durationMs = c.getLong(i("duration_ms")),
            avgSpeedKmh = c.getDouble(i("avg_speed_kmh")),
            maxSpeedKmh = c.getDouble(i("max_speed_kmh")),
            gpsQuality = c.getDouble(i("gps_quality")),
            sensorQuality = c.getDouble(i("sensor_quality")),
            safetyScore = if (c.isNull(i("safety_score"))) null else c.getInt(i("safety_score")),
            xp = if (c.isNull(i("xp"))) null else c.getInt(i("xp")),
            rewardPoints = if (c.isNull(i("reward_points"))) null else c.getInt(i("reward_points")),
            status = c.getString(i("status")),
            xpBreakdownJson = getStringOrNull(c, "xp_breakdown_json"),
            eligibilityReason = getStringOrNull(c, "eligibility_reason"),
            telemetryQuality = getDoubleOrNull(c, "telemetry_quality"),
            antiGamingFlagsJson = getStringOrNull(c, "anti_gaming_flags_json"),
            engineVersion = getStringOrNull(c, "engine_version"),
            tripClassification = getStringOrNull(c, "trip_classification") ?: "ELIGIBLE",
            discardAfterMs = getLongOrNull(c, "discard_after_ms"),
            roadZoneType = getStringOrNull(c, "road_zone_type") ?: "UNKNOWN",
            roadName = getStringOrNull(c, "road_name"),
            roadPlaceId = getStringOrNull(c, "road_place_id"),
            roadSpeedLimitKmh = getDoubleOrNull(c, "road_speed_limit_kmh"),
            roadContextConfidence = getDoubleOrNull(c, "road_context_confidence") ?: 0.0,
            roadContextSource = getStringOrNull(c, "road_context_source") ?: "NONE",
            zoneProfileJson = getStringOrNull(c, "zone_profile_json"),
            mobilityMode = getStringOrNull(c, "mobility_mode") ?: "UNKNOWN",
            mobilityConfidence = getIntOrNull(c, "mobility_confidence") ?: 0,
            mobilityReason = getStringOrNull(c, "mobility_reason"),
            roadMatchRatio = getDoubleOrNull(c, "road_match_ratio") ?: 0.0,
            syncStatus = getStringOrNull(c, "sync_status") ?: "PENDING",
            lastSyncError = getStringOrNull(c, "last_sync_error"),
        )
    }

    /**
     * Merge authenticated server snapshots without replacing trip rows.
     * REPLACE could cascade-delete local telemetry and driving-event children.
     */
    fun upsertServerTrips(userId: String, trips: List<TripRecord>): Int {
        if (userId.isBlank() || trips.isEmpty()) return 0
        val db = writableDatabase
        val now = System.currentTimeMillis()
        var merged = 0
        db.beginTransaction()
        try {
            trips.forEach { trip ->
                if (trip.id.isBlank() || trip.startedAt <= 0L) return@forEach

                var exists = false
                var existingOwner: String? = null
                var existingSyncStatus: String? = null
                var existingError: String? = null
                db.rawQuery(
                    "SELECT user_id, sync_status, last_sync_error FROM trips WHERE id=?",
                    arrayOf(trip.id),
                ).use { cursor ->
                    if (cursor.moveToFirst()) {
                        exists = true
                        existingOwner = if (cursor.isNull(0)) null else cursor.getString(0)
                        existingSyncStatus = if (cursor.isNull(1)) null else cursor.getString(1)
                        existingError = if (cursor.isNull(2)) null else cursor.getString(2)
                    }
                }

                // Never reassign an existing UUID from another signed-in user.
                if (existingOwner != null && existingOwner != userId) return@forEach

                var hasLocalSamples = false
                if (exists && existingSyncStatus in setOf("PENDING", "FAILED", "SYNCING")) {
                    db.rawQuery(
                        "SELECT EXISTS(SELECT 1 FROM sensor_samples WHERE trip_id=?)",
                        arrayOf(trip.id),
                    ).use { cursor ->
                        hasLocalSamples = cursor.moveToFirst() && cursor.getInt(0) == 1
                    }
                }

                // Metadata-only server rows may still be uploadable from local evidence.
                val preserveLocalUpload = hasLocalSamples &&
                    existingSyncStatus in setOf("PENDING", "FAILED", "SYNCING") &&
                    trip.status == "COMPLETED" &&
                    trip.syncStatus == "BLOCKED"

                val values = ContentValues().apply {
                    put("id", trip.id)
                    put("client_trip_id", trip.id)
                    put("user_id", userId)
                    put("started_at", trip.startedAt)
                    if (trip.endedAt == null) putNull("ended_at") else put("ended_at", trip.endedAt)
                    put("distance_m", trip.distanceM)
                    put("duration_ms", trip.durationMs)
                    put("avg_speed_kmh", trip.avgSpeedKmh)
                    put("max_speed_kmh", trip.maxSpeedKmh)
                    put("gps_quality", trip.gpsQuality)
                    put("sensor_quality", trip.sensorQuality)
                    if (trip.safetyScore == null) putNull("safety_score") else put("safety_score", trip.safetyScore)
                    if (trip.xp == null) putNull("xp") else put("xp", trip.xp)
                    if (trip.rewardPoints == null) putNull("reward_points") else put("reward_points", trip.rewardPoints)
                    put("status", trip.status)
                    if (trip.eligibilityReason == null) putNull("eligibility_reason") else put("eligibility_reason", trip.eligibilityReason)
                    put("telemetry_quality", trip.telemetryQuality ?: 0.0)
                    put("anti_gaming_flags_json", trip.antiGamingFlagsJson ?: "[]")
                    if (trip.engineVersion == null) putNull("engine_version") else put("engine_version", trip.engineVersion)
                    put("trip_classification", trip.tripClassification)
                    put("road_zone_type", trip.roadZoneType)
                    if (trip.roadName == null) putNull("road_name") else put("road_name", trip.roadName)
                    if (trip.roadPlaceId == null) putNull("road_place_id") else put("road_place_id", trip.roadPlaceId)
                    if (trip.roadSpeedLimitKmh == null) putNull("road_speed_limit_kmh") else put("road_speed_limit_kmh", trip.roadSpeedLimitKmh)
                    put("road_context_confidence", trip.roadContextConfidence)
                    put("road_context_source", trip.roadContextSource)
                    put("zone_profile_json", trip.zoneProfileJson ?: "{}")
                    put("mobility_mode", trip.mobilityMode)
                    put("mobility_confidence", trip.mobilityConfidence)
                    if (trip.mobilityReason == null) putNull("mobility_reason") else put("mobility_reason", trip.mobilityReason)
                    put("road_match_ratio", trip.roadMatchRatio)
                    put("sync_status", if (preserveLocalUpload) existingSyncStatus else trip.syncStatus)
                    val error = if (preserveLocalUpload) existingError else trip.lastSyncError
                    if (error == null) putNull("last_sync_error") else put("last_sync_error", error)
                    put("last_sync_at", now)
                }

                db.insertWithOnConflict("trips", null, values, SQLiteDatabase.CONFLICT_IGNORE)
                val updateValues = ContentValues(values).apply {
                    remove("id")
                    remove("client_trip_id")
                }
                db.update(
                    "trips",
                    updateValues,
                    "id=? AND (user_id=? OR user_id IS NULL)",
                    arrayOf(trip.id, userId),
                )
                merged++
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return merged
    }

    /** Cloud COMPLETED rows with a stored asset can be finalized without re-upload. */
    fun getServerPendingTrips(userId: String): List<TripRecord> {
        if (userId.isBlank()) return emptyList()
        val out = mutableListOf<TripRecord>()
        readableDatabase.query(
            "trips", null,
            "sync_status IN ('SERVER_PENDING', 'SERVER_RETRY') AND status='COMPLETED' AND user_id=?",
            arrayOf(userId), null, null, "started_at ASC",
        ).use { cursor ->
            while (cursor.moveToNext()) out += mapTripRecord(cursor)
        }
        return out
    }

    /** Cheap local guard used by the periodic recovery backstop; performs no network work. */
    fun hasRetryableSyncTrips(userId: String): Boolean {
        if (userId.isBlank()) return false
        readableDatabase.rawQuery(
            """
            SELECT EXISTS(
                SELECT 1 FROM trips
                WHERE user_id=?
                  AND status='COMPLETED'
                  AND (
                    (sync_status IN ('PENDING', 'FAILED', 'SYNCING') AND trip_classification='ELIGIBLE')
                    OR sync_status IN ('SERVER_PENDING', 'SERVER_RETRY')
                  )
            )
            """.trimIndent(),
            arrayOf(userId),
        ).use { cursor ->
            return cursor.moveToFirst() && cursor.getInt(0) == 1
        }
    }

    fun getVerifiedProgress(userId: String): VerifiedProgress {
        if (userId.isBlank()) return VerifiedProgress()
        readableDatabase.rawQuery(
            """
            SELECT
                COALESCE(SUM(xp), 0) AS total_xp,
                COALESCE(SUM(reward_points), 0) AS total_points,
                COUNT(*) AS verified_trips,
                MAX(safety_score) AS best_safety_score
            FROM trips
            WHERE user_id=? AND status='VALIDATED' AND sync_status='SYNCED'
            """.trimIndent(),
            arrayOf(userId),
        ).use { cursor ->
            if (!cursor.moveToFirst()) return VerifiedProgress()
            return VerifiedProgress(
                totalXp = cursor.getInt(cursor.getColumnIndexOrThrow("total_xp")),
                totalPoints = cursor.getInt(cursor.getColumnIndexOrThrow("total_points")),
                verifiedTrips = cursor.getInt(cursor.getColumnIndexOrThrow("verified_trips")),
                bestSafetyScore = if (cursor.isNull(cursor.getColumnIndexOrThrow("best_safety_score"))) {
                    null
                } else {
                    cursor.getInt(cursor.getColumnIndexOrThrow("best_safety_score"))
                },
            )
        }
    }

    fun listTrips(userId: String): List<TripRecord> {
        if (userId.isBlank()) return emptyList()
        purgeExpiredDiscardedTrips()
        val out = mutableListOf<TripRecord>()
        readableDatabase.query(
            "trips", null, "user_id=? AND status<>'DISCARDED_NOISE'",
            arrayOf(userId), null, null, "started_at DESC", null
        ).use { c ->
            while (c.moveToNext()) {
                out += mapTripRecord(c)
            }
        }
        return out
    }

    fun listEvents(tripId: String, userId: String): List<DrivingEvent> {
        if (userId.isBlank()) return emptyList()
        val out = mutableListOf<DrivingEvent>()
        readableDatabase.rawQuery(
            """
            SELECT driving_events.*
            FROM driving_events
            INNER JOIN trips ON trips.id = driving_events.trip_id
            WHERE driving_events.trip_id=? AND trips.user_id=?
            ORDER BY driving_events.timestamp_ms ASC
            """.trimIndent(),
            arrayOf(tripId, userId)
        ).use { c ->
            while (c.moveToNext()) {
                fun i(n: String) = c.getColumnIndexOrThrow(n)
                out += DrivingEvent(
                    c.getString(i("trip_id")),
                    c.getLong(i("timestamp_ms")),
                    EventType.valueOf(c.getString(i("type"))),
                    EventSeverity.valueOf(c.getString(i("severity"))),
                    c.getDouble(i("confidence")),
                    c.getDouble(i("speed_kmh")),
                    c.getDouble(i("long_acc")),
                    c.getDouble(i("lat_acc")),
                    c.getString(i("detail"))
                )
            }
        }
        return out
    }

    fun listSamples(tripId: String, userId: String): List<SensorSample> {
        if (userId.isBlank()) return emptyList()
        val out = mutableListOf<SensorSample>()
        readableDatabase.rawQuery(
            """
            SELECT sensor_samples.*
            FROM sensor_samples
            INNER JOIN trips ON trips.id = sensor_samples.trip_id
            WHERE sensor_samples.trip_id=? AND trips.user_id=?
            ORDER BY sensor_samples.timestamp_ms ASC
            """.trimIndent(),
            arrayOf(tripId, userId)
        ).use { c ->
            while (c.moveToNext()) {
                fun i(n: String) = c.getColumnIndexOrThrow(n)
                out += SensorSample(
                    c.getString(i("trip_id")),
                    c.getLong(i("timestamp_ms")),
                    getDoubleOrNull(c, "latitude"),
                    getDoubleOrNull(c, "longitude"),
                    getDoubleOrNull(c, "accuracy_m"),
                    getDoubleOrNull(c, "speed_kmh"),
                    getDoubleOrNull(c, "bearing_deg"),
                    getDoubleOrNull(c, "ax"),
                    getDoubleOrNull(c, "ay"),
                    getDoubleOrNull(c, "az"),
                    getDoubleOrNull(c, "gx"),
                    getDoubleOrNull(c, "gy"),
                    getDoubleOrNull(c, "gz"),
                    getDoubleOrNull(c, "lax"),
                    getDoubleOrNull(c, "lay"),
                    getDoubleOrNull(c, "laz"),
                    getDoubleOrNull(c, "rx"),
                    getDoubleOrNull(c, "ry"),
                    getDoubleOrNull(c, "rz"),
                    getDoubleOrNull(c, "rw"),
                    getDoubleOrNull(c, "long_acc"),
                    getDoubleOrNull(c, "lat_acc"),
                    getDoubleOrNull(c, "vertical_acc"),
                    getDoubleOrNull(c, "jerk_long"),
                    getDoubleOrNull(c, "jerk_lat"),
                    getLongOrNull(c, "location_timestamp_ms")
                )
            }
        }
        return out
    }

    private fun getDoubleOrNull(c: android.database.Cursor, column: String): Double? {
        val idx = c.getColumnIndex(column)
        return if (idx < 0 || c.isNull(idx)) null else c.getDouble(idx)
    }

    fun listVehicles(userId: String): List<Vehicle> {
        if (userId.isBlank()) return emptyList()
        val out = mutableListOf<Vehicle>()
        readableDatabase.query(
            "vehicles", null, "user_id=?", arrayOf(userId), null, null, "is_primary DESC, make ASC"
        ).use { c ->
            while (c.moveToNext()) {
                out += Vehicle(
                    c.getString(c.getColumnIndexOrThrow("id")),
                    c.getString(c.getColumnIndexOrThrow("make")) ?: "",
                    c.getString(c.getColumnIndexOrThrow("model")) ?: "",
                    getStringOrNull(c, "registration_number"),
                    getStringOrNull(c, "vehicle_type") ?: "other",
                    c.getInt(c.getColumnIndexOrThrow("is_primary")) == 1,
                )
            }
        }
        return out
    }

    fun upsertVehicles(userId: String, vehicles: List<Vehicle>) {
        if (userId.isBlank() || vehicles.isEmpty()) return
        val database = writableDatabase
        database.beginTransaction()
        try {
            database.execSQL(
                "INSERT OR IGNORE INTO users(id, total_xp, total_points) VALUES(?,0,0)",
                arrayOf(userId),
            )
            vehicles.forEach { vehicle ->
                val existingOwner = database.rawQuery(
                    "SELECT user_id FROM vehicles WHERE id=? LIMIT 1",
                    arrayOf(vehicle.id),
                ).use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
                if (existingOwner != null && existingOwner != userId) return@forEach
                if (vehicle.isPrimary) {
                    database.execSQL(
                        "UPDATE vehicles SET is_primary=0 WHERE user_id=? AND id<>?",
                        arrayOf(userId, vehicle.id),
                    )
                }
                val values = android.content.ContentValues().apply {
                    put("id", vehicle.id)
                    put("user_id", userId)
                    put("make", vehicle.make)
                    put("model", vehicle.model)
                    put("registration_number", vehicle.registrationNumber)
                    put("vehicle_type", vehicle.vehicleType)
                    put("is_primary", if (vehicle.isPrimary) 1 else 0)
                }
                val updated = database.update(
                    "vehicles",
                    values,
                    "id=? AND user_id=?",
                    arrayOf(vehicle.id, userId),
                )
                if (updated == 0) {
                    database.insertWithOnConflict("vehicles", null, values, SQLiteDatabase.CONFLICT_IGNORE)
                }
            }
            database.setTransactionSuccessful()
        } finally {
            database.endTransaction()
        }
    }

    fun insertVehicle(
        userId: String,
        make: String,
        model: String,
        registrationNumber: String? = null,
        vehicleType: String = "other",
        isPrimary: Boolean = false,
    ): Vehicle {
        val vehicle = Vehicle(
            id = UUID.randomUUID().toString(),
            make = make.trim(),
            model = model.trim(),
            registrationNumber = registrationNumber?.trim()?.uppercase()?.ifBlank { null },
            vehicleType = vehicleType,
            isPrimary = isPrimary,
        )
        upsertVehicles(userId, listOf(vehicle))
        return vehicle
    }

    fun tripCountOnLocalDate(userId: String, epochMs: Long): Int {
        if (userId.isBlank()) return 0
        val zone = ZoneId.systemDefault()
        val date = Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate()
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        readableDatabase.query(
            "trips",
            arrayOf("id"),
            "user_id=? AND status='COMPLETED' AND trip_classification='ELIGIBLE' AND ended_at>=? AND ended_at<?",
            arrayOf(userId, start.toString(), end.toString()),
            null, null, null,
        ).use { c -> return c.count }
    }

    fun streakDaysBeforeOrIncluding(userId: String, endedAtMs: Long): Int {
        if (userId.isBlank()) return 1
        val completed = mutableSetOf<String>()
        readableDatabase.query(
            "trips",
            arrayOf("ended_at"),
            "user_id=? AND status='COMPLETED' AND trip_classification='ELIGIBLE' AND ended_at IS NOT NULL",
            arrayOf(userId), null, null, "ended_at DESC",
        ).use { c ->
            while (c.moveToNext()) {
                val t = c.getLong(0)
                if (t <= endedAtMs) {
                    completed += Instant.ofEpochMilli(t).atZone(ZoneId.systemDefault()).toLocalDate().toString()
                }
            }
        }
        if (completed.isEmpty()) return 1
        var cursor = Instant.ofEpochMilli(endedAtMs).atZone(ZoneId.systemDefault()).toLocalDate()
        var streak = 0
        while (completed.contains(cursor.toString())) {
            streak++
            cursor = cursor.minusDays(1)
        }
        return streak.coerceAtLeast(1)
    }

    fun hasCompletedTripOnDate(userId: String, endedAtMs: Long): Boolean {
        if (userId.isBlank()) return false
        val zone = ZoneId.systemDefault()
        val date = Instant.ofEpochMilli(endedAtMs).atZone(zone).toLocalDate()
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()

        readableDatabase.query(
            "trips",
            arrayOf("id"),
            "user_id=? AND status='COMPLETED' AND trip_classification='ELIGIBLE' AND ended_at>=? AND ended_at<?",
            arrayOf(userId, start.toString(), end.toString()),
            null,
            null,
            null,
            "1",
        ).use { cursor ->
            return cursor.moveToFirst()
        }
    }

    fun previousStreakDays(userId: String, endedAtMs: Long): Int {
        if (userId.isBlank()) return 0
        val zone = ZoneId.systemDefault()
        val currentDate = Instant.ofEpochMilli(endedAtMs).atZone(zone).toLocalDate()
        val dates = mutableSetOf<String>()

        readableDatabase.query(
            "trips",
            arrayOf("ended_at"),
            "user_id=? AND status='COMPLETED' AND trip_classification='ELIGIBLE' AND ended_at IS NOT NULL",
            arrayOf(userId),
            null,
            null,
            "ended_at DESC",
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val tripDate = Instant.ofEpochMilli(cursor.getLong(0)).atZone(zone).toLocalDate()
                if (tripDate.isBefore(currentDate)) {
                    dates += tripDate.toString()
                }
            }
        }

        var cursorDate = currentDate.minusDays(1)
        var streak = 0

        while (dates.contains(cursorDate.toString())) {
            streak++
            cursorDate = cursorDate.minusDays(1)
        }

        return streak
    }

    fun exportJson(userId: String): String {
        require(userId.isNotBlank()) { "A signed-in user is required to export telemetry." }
        val root = JSONObject()
            .put("schemaVersion", 8)
            .put("app", "CrediSafe Android Pilot")
            .put("exportedAt", System.currentTimeMillis())
        root.put("trips", tableForUser("trips", userId))
        root.put("events", relatedTableForUser("driving_events", userId))
        root.put("sensorSamples", relatedTableForUser("sensor_samples", userId))
        return root.toString(2)
    }

    private fun tableForUser(t: String, userId: String): JSONArray {
        val a = JSONArray()
        readableDatabase.query(t, null, "user_id=?", arrayOf(userId), null, null, null).use { c ->
            appendRows(a, c)
        }
        return a
    }

    private fun relatedTableForUser(t: String, userId: String): JSONArray {
        val a = JSONArray()
        val sql = """
            SELECT $t.*
            FROM $t
            INNER JOIN trips ON trips.id = $t.trip_id
            WHERE trips.user_id=?
        """.trimIndent()
        readableDatabase.rawQuery(sql, arrayOf(userId)).use { c -> appendRows(a, c) }
        return a
    }

    private fun appendRows(a: JSONArray, c: android.database.Cursor) {
        while (c.moveToNext()) {
            val o = JSONObject()
            for (i in 0 until c.columnCount) {
                o.put(c.getColumnName(i), if (c.isNull(i)) JSONObject.NULL else c.getString(i))
            }
            a.put(o)
        }
    }

    private fun bindDouble(stmt: android.database.sqlite.SQLiteStatement, index: Int, value: Double?) {
        if (value == null || value.isNaN()) stmt.bindNull(index) else stmt.bindDouble(index, value)
    }

    private fun getStringOrNull(c: android.database.Cursor, column: String): String? {
        val idx = c.getColumnIndex(column)
        return if (idx < 0 || c.isNull(idx)) null else c.getString(idx)
    }

    private fun getLongOrNull(c: android.database.Cursor, column: String): Long? {
        val idx = c.getColumnIndex(column)
        return if (idx < 0 || c.isNull(idx)) null else c.getLong(idx)
    }

    private fun getIntOrNull(c: android.database.Cursor, column: String): Int? {
        val idx = c.getColumnIndex(column)
        return if (idx < 0 || c.isNull(idx)) null else c.getInt(idx)
    }

    private fun hasColumn(c: android.database.Cursor, name: String): Boolean = c.getColumnIndex(name) >= 0

    companion object {
        private const val DB_NAME = "credisafe.db"
        private const val DB_VERSION = 11
    }
}
