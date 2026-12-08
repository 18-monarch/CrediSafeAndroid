import express from 'express';
import cors from 'cors';
import compression from 'compression';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import db from './db/knex.js';
import v1Router from './api/v1.js';
import { internalAdminRouter } from './api/internalAdmin.js';
import { verifyToken } from './auth/authService.js';
import { updateLiveTrip, endLiveTrip } from './sync/liveStore.js';

dotenv.config();

const app = express();

// Render terminates inbound TLS at its load balancer and forwards X-Forwarded-* headers.
// Trust exactly the single Render proxy hop; do not trust arbitrary forwarded chains.
app.set('trust proxy', 1);
const port = process.env.PORT || 3000;
const server = createServer(app);

app.disable('x-powered-by');
app.use(helmet());
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
app.use(cors({
  origin: allowedOrigins.length > 0 ? allowedOrigins : false,
  methods: ['GET', 'POST'],
}));
app.use(compression());
// Compressed telemetry is base64-encoded in JSON. Keep transport limits aligned
// with telemetryService's 7 MB compressed binary cap (about 9.34 MB base64).
app.use(express.json({ limit: '10mb' }));
app.use('/v1/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/v1/road', rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));

app.get('/health', async (_req, res) => {
  try {
    const result = await db.raw(`
      WITH required(table_name, column_name) AS (
        VALUES
          ('users', 'id'),
          ('users', 'name'),
          ('users', 'city'),
          ('users', 'total_xp'),
          ('users', 'total_points'),
          ('users', 'current_level'),
          ('android_app_status', 'user_id'),
          ('android_app_status', 'app_version'),
          ('android_app_status', 'version_code'),
          ('android_app_status', 'distribution_channel'),
          ('android_app_status', 'last_seen_at'),
          ('vehicles', 'id'),
          ('vehicles', 'user_id'),
          ('vehicles', 'registration_number'),
          ('vehicles', 'make_model'),
          ('vehicles', 'make'),
          ('vehicles', 'model'),
          ('vehicles', 'vehicle_type'),
          ('vehicles', 'is_primary'),
          ('vehicles', 'verification_status'),
          ('vehicles', 'created_at'),
          ('trips', 'id'),
          ('trips', 'user_id'),
          ('trips', 'vehicle_id'),
          ('trips', 'started_at'),
          ('trips', 'ended_at'),
          ('trips', 'distance_m'),
          ('trips', 'duration_ms'),
          ('trips', 'safety_score'),
          ('trips', 'engine_version'),
          ('trips', 'mobility_mode'),
          ('trips', 'status'),
          ('trip_metrics', 'trip_id'),
          ('trip_metrics', 'avg_speed_kmh'),
          ('trip_metrics', 'max_speed_kmh'),
          ('trip_metrics', 'gps_quality'),
          ('telemetry_assets', 'trip_id'),
          ('telemetry_assets', 'sample_count'),
          ('xp_ledger', 'user_id'),
          ('xp_ledger', 'delta_xp'),
          ('xp_ledger', 'reason_code'),
          ('xp_ledger', 'ruleset_version'),
          ('xp_ledger', 'source_type'),
          ('xp_ledger', 'created_at'),
          ('reward_ledger', 'user_id'),
          ('reward_ledger', 'points'),
          ('reward_ledger', 'activity_type'),
          ('reward_ledger', 'created_at'),
          ('web_account_links', 'supabase_user_id'),
          ('web_account_links', 'android_user_id'),
          ('web_account_links', 'status'),
          ('web_account_links', 'linked_at'),
          ('web_account_links', 'imported_vehicle_count')
      )
      , missing AS (
        SELECT required.table_name, required.column_name
        FROM required
        LEFT JOIN information_schema.columns actual
          ON actual.table_schema = 'public'
         AND actual.table_name = required.table_name
         AND actual.column_name = required.column_name
        WHERE actual.column_name IS NULL
      )
      SELECT
        (SELECT to_regclass('public.users')) AS users_table,
        (SELECT to_regclass('public.auth_refresh_sessions')) AS refresh_sessions_table,
        ARRAY(
          SELECT missing.table_name || '.' || missing.column_name
          FROM missing
          ORDER BY missing.table_name, missing.column_name
        ) AS missing_columns
    `);
    const row = result.rows?.[0];
    const missingColumns = Array.isArray(row?.missing_columns) ? row.missing_columns : [];
    const authReady = Boolean(row?.users_table && row?.refresh_sessions_table);
    const webAccountDataReady = missingColumns.length === 0;

    if (!webAccountDataReady) {
      // Only fixed schema identifiers are reported; no rows or account details.
      console.error('[health] web account data schema incomplete', {
        missingCount: missingColumns.length,
        missingColumns,
      });
    }

    if (!authReady) {
      return res.status(503).json({
        status: 'degraded',
        database: 'ok',
        authReady: false,
        webAccountDataReady,
        version: '2.7.0',
      });
    }

    return res.json({
      status: 'ok',
      database: 'ok',
      authReady: true,
      webAccountDataReady,
      version: '2.7.0',
    });
  } catch (error) {
    console.error('[health] database readiness probe failed', {
      name: error instanceof Error ? error.name : typeof error,
      code: typeof (error as any)?.code === 'string' ? (error as any).code : undefined,
    });
    return res.status(503).json({
      status: 'degraded',
      database: 'down',
      authReady: false,
      webAccountDataReady: false,
      version: '2.7.0',
    });
  }
});

app.use('/v1/internal', rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false }), internalAdminRouter);
app.use('/v1', v1Router);


// Normalize body-parser failures so a large but otherwise valid telemetry request
// is reported as HTTP 413 instead of an opaque proxy/server failure.
app.use((error: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error?.type === 'entity.too.large' || error?.status === 413) {
    return res.status(413).json({
      error: {
        code: 'request_payload_too_large',
        message: 'Request body exceeds the 10 MB API limit. The journey remains on the phone; update CrediSafe and retry.',
      },
    });
  }
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({
      error: { code: 'invalid_json', message: 'Request body must contain valid JSON.' },
    });
  }
  return next(error);
});

// WebSocket Server
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', async (request, socket, head) => {
  const url = new URL(request.url || '', `http://${request.headers.host}`);
  if (url.pathname.startsWith('/v1/live/trips/')) {
    const tripId = url.pathname.split('/').pop();
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;

    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const decoded = verifyToken(token);
    if (!decoded || !tripId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    try {
      const account = await db('users')
        .select('account_status', 'session_version')
        .where({ id: decoded.userId })
        .first();
      if (!account || account.account_status === 'SUSPENDED') {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (Number(decoded.sessionVersion ?? 0) !== Number(account.session_version ?? 0)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      if (decoded.sessionId) {
        const activeSession = await db('auth_refresh_sessions')
          .select('id')
          .where({ id: decoded.sessionId, user_id: decoded.userId })
          .whereNull('revoked_at')
          .where('expires_at', '>', new Date())
          .first();
        if (!activeSession) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
      }
    } catch {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, tripId, decoded.userId);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket, _request: any, tripId: string, userId: string) => {
  console.log(`Live stream connected: Trip ${tripId} by User ${userId}`);

  ws.on('message', (data) => {
    try {
      const frame = JSON.parse(data.toString());
      updateLiveTrip(tripId, userId, frame);
    } catch (err) {
      console.error('Invalid live frame', err);
    }
  });

  ws.on('close', () => {
    console.log(`Live stream closed: Trip ${tripId}`);
    // We don't immediately end the trip in store, let it timeout or wait for completion API
  });
});

server.listen(port, () => {
  console.log(`CrediSafe Backend listening at http://localhost:${port}`);
});
