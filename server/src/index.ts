import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { env } from './env.js';
import { attachAuth, assertSameOrigin } from './auth.js';
import { HttpError } from './util.js';
import { initRealtime } from './realtime.js';
import { metaRouter } from './routes/meta.js';
import { channelRouter } from './routes/channels.js';
import { messageRouter } from './routes/messages.js';
import { adminRouter } from './routes/admin.js';
import { kbRouter } from './routes/kb.js';
import { db, getWorkspace } from './db.js';
import { recoveryRouter } from './routes/recovery.js';
import { notificationRouter } from './routes/notifications.js';
import { searchRouter } from './routes/search.js';
import { groupsRouter } from './routes/groups.js';
import { reviewRouter } from './routes/review.js';
import { filesRouter } from './routes/files.js';
import { mfaRouter } from './routes/mfa.js';
import { startBackupScheduler } from './backup.js';
import { startOffsiteScheduler } from './offsite.js';
import { searchThread } from './search-thread.js';
import { startRetentionScheduler } from './retention.js';
import { startFileCleanupScheduler } from './files.js';
import { startScheduledMessageScheduler } from './scheduled.js';
import { startDigestScheduler } from './digest.js';
import { startReminderScheduler } from './reminders.js';
import { startKbSyncScheduler } from './kb-sync.js';
import { scheduleBackfill } from './embedding-backfill.js';
import { eventsRouter } from './routes/events.js';
import { tutorRouter } from './routes/tutor.js';
import { ssoRouter } from './routes/sso.js';
import { studyRouter } from './study/routes.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (env.isProduction) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval' blob:",
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "font-src 'self' data:",
        "connect-src 'self' https: http:",
        // PairPal runs code in hidden frames of pycode, arr and dbify (see PAIR_*_URL).
        `frame-src 'self' ${[...new Set(Object.values(env.pair.runners).filter(Boolean).map((u) => new URL(u).origin))].join(' ')}`.trim(),
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; '),
    );
  }
  next();
});

app.use(express.json({ limit: '12mb' }));
app.use(assertSameOrigin);
app.use(attachAuth);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, name: 'accord', version: '0.1.0' });
});

app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  const workspace = getWorkspace();
  if (!workspace?.disabled_at) return next();
  const allowed = new Set([
    '/api/bootstrap',
    '/api/health',
    '/api/login',
    '/api/setup',
    '/api/logout',
    '/api/me',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/mfa',
    '/api/auth/verify-email',
    '/api/auth/resend-verification',
    '/api/auth/sso/status',
    '/api/auth/sso/start',
    '/api/auth/sso/callback',
    '/api/admin/workspace/enable',
  ]);
  if (allowed.has(req.path)) return next();
  res.status(403).json({ error: 'This workspace is disabled.', code: 'workspace_disabled' });
});

app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  const authUser = (req as import('./auth.js').AuthedRequest).user;
  if (!authUser || (authUser.emailVerified && !authUser.mustChangePassword)) return next();
  const allowed = new Set([
    '/api/bootstrap',
    '/api/health',
    '/api/logout',
    '/api/me',
    '/api/auth/verify-email',
    '/api/auth/resend-verification',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/mfa',
    '/api/auth/sso/start',
    '/api/auth/sso/callback',
    '/api/auth/sso/status',
    '/api/auth/temporary-password',
  ]);
  if (allowed.has(req.path)) return next();
  if (authUser.mustChangePassword) {
    res.status(403).json({ error: 'Choose your own password to continue.', code: 'password_change_required' });
    return;
  }
  res.status(403).json({ error: 'Verify your email address to continue.', code: 'email_unverified' });
});

app.use('/api', metaRouter);
app.use('/api', recoveryRouter);
app.use('/api', mfaRouter);
app.use('/api', ssoRouter);
app.use('/api', notificationRouter);
app.use('/api', searchRouter);
app.use('/api', filesRouter);
app.use('/api', channelRouter);
app.use('/api', messageRouter);
app.use('/api', eventsRouter);
app.use('/api', tutorRouter);
app.use('/api/study', studyRouter);
app.use('/api/admin', groupsRouter);
app.use('/api/admin', reviewRouter);
app.use('/api/admin', adminRouter);
app.use('/api/kb', kbRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

const indexHtml = resolve(env.webDist, 'index.html');
if (existsSync(env.webDist)) {
  app.use(
    express.static(env.webDist, {
      index: 'index.html',
      maxAge: '1h',
      setHeaders: (res, path) => {
        if (path.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
}
app.use((req, res, next) => {
  if (
    req.method === 'GET' &&
    !req.path.startsWith('/api') &&
    !req.path.startsWith('/socket.io') &&
    existsSync(indexHtml)
  ) {
    res.sendFile(indexHtml);
    return;
  }
  next();
});

app.use(
  (
    error: Error & { status?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const status =
      error instanceof HttpError
        ? error.status
        : typeof error.status === 'number'
          ? error.status
          : 500;
    if (status >= 500) console.error('[accord] request failed:', error);
    if (res.headersSent) return;
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : error.message });
  },
);

const server = createServer(app);
initRealtime(server);
startBackupScheduler();
startOffsiteScheduler();
searchThread.start();
startRetentionScheduler();
startFileCleanupScheduler();
startScheduledMessageScheduler();
startDigestScheduler();
startReminderScheduler();
startKbSyncScheduler();
// Embed anything the current embedding model hasn't seen (after an upgrade, a model change, or a restart mid-way).
setTimeout(() => { const ws = getWorkspace(); if (ws) scheduleBackfill(ws.id); }, 5_000).unref();

server.listen(env.port, '0.0.0.0', () => {
  console.log(`[accord] listening on http://0.0.0.0:${env.port}`);
  console.log(`[accord] data directory: ${env.dataDir}`);
  if (!existsSync(indexHtml)) {
    console.warn('[accord] web build not found — run "npm run build" or use the Vite dev server.');
  }
});

function shutdown(signal: string): void {
  console.log(`[accord] ${signal} received, shutting down`);
  server.close(() => {
    try {
      db.close();
    } catch {
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
