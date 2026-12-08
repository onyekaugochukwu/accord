import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth.js';
import { db } from '../db.js';
import { asyncHandler, param } from '../http.js';
import {
  getNotificationPreferences,
  saveNotificationPreferences,
  serializeNotification,
  type NotificationPreferences,
  type NotificationRow,
} from '../notifications.js';
import { getVapidPublicKey } from '../push.js';
import { sendDigestForUser } from '../digest.js';
import { z } from 'zod';
import { parse } from '../http.js';
import { newId } from '../util.js';
import { now } from '../util.js';

export const notificationRouter = Router();
notificationRouter.use(requireAuth);

notificationRouter.get('/notifications', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const rows = db
    .prepare(
      `SELECT * FROM notifications WHERE user_id=? AND workspace_id=?
       ORDER BY created_at DESC LIMIT 60`,
    )
    .all(user.id, user.workspaceId) as unknown as NotificationRow[];
  const unread = db
    .prepare(
      'SELECT COUNT(*) AS total FROM notifications WHERE user_id=? AND workspace_id=? AND read_at IS NULL',
    )
    .get(user.id, user.workspaceId) as { total: number };
  res.json({
    notifications: rows.map(serializeNotification),
    unreadCount: Number(unread.total) || 0,
  });
});

notificationRouter.post('/notifications/read-all', (req, res) => {
  const user = (req as AuthedRequest).user!;
  db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(
    now(),
    user.id,
  );
  res.json({ ok: true });
});

notificationRouter.post(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    const user = (req as AuthedRequest).user!;
    db.prepare('UPDATE notifications SET read_at=? WHERE id=? AND user_id=?').run(
      now(),
      param(req, 'id'),
      user.id,
    );
    res.json({ ok: true });
  }),
);

notificationRouter.get('/me/notification-preferences', (req, res) => {
  const user = (req as AuthedRequest).user!;
  res.json({ preferences: getNotificationPreferences(user.id) });
});

const prefsSchema = z.object({
  emailMentions: z.boolean(),
  emailReplies: z.boolean(),
  emailDrafts: z.boolean(),
  emailAnswers: z.boolean(),
  emailAnnouncements: z.boolean(),
  pushMentions: z.boolean(),
  pushReplies: z.boolean(),
  pushDrafts: z.boolean(),
  pushAnswers: z.boolean(),
  pushAnnouncements: z.boolean(),
  emailDigest: z.boolean(),
});

notificationRouter.put('/me/notification-preferences', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const input = parse(prefsSchema, req.body);
  const existing = getNotificationPreferences(user.id);
  res.json({
    preferences: saveNotificationPreferences(user.id, {
      ...input,
      lastDigestAt: existing.lastDigestAt,
    }),
  });
});

notificationRouter.get('/push/public-key', (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(1000), auth: z.string().min(1).max(500) }),
});

notificationRouter.post('/push/subscribe', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const input = parse(subscribeSchema, req.body);
  db.prepare(
    `INSERT INTO push_subscriptions (id,user_id,endpoint,p256dh,auth,created_at,last_seen)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(user_id,endpoint) DO UPDATE SET
       p256dh=excluded.p256dh, auth=excluded.auth, last_seen=excluded.last_seen`,
  ).run(newId(), user.id, input.endpoint, input.keys.p256dh, input.keys.auth, now(), now());
  res.status(201).json({ ok: true });
});

notificationRouter.delete('/push/subscribe', (req, res) => {
  const user = (req as AuthedRequest).user!;
  const schema = z.object({ endpoint: z.string().min(1).max(2000) });
  const input = parse(schema, req.body);
  db.prepare('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?').run(
    user.id,
    input.endpoint,
  );
  res.json({ ok: true });
});

notificationRouter.post('/me/digest', asyncHandler(async (req, res) => {
  const user = (req as AuthedRequest).user!;
  const sent = await sendDigestForUser(user.id, true);
  if (!sent) {
    res.status(400).json({ error: 'Digest requires SMTP and a reviewer account' });
    return;
  }
  res.json({ ok: true });
}));

// keep the preferences type exported for client parity checks
export type { NotificationPreferences };
