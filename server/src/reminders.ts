import { reviewersForChannel } from './access.js';
import { db, getChannel, workspaceSettings, type WorkspaceRow } from './db.js';
import { listGaps } from './gaps.js';
import { createNotification } from './notifications.js';
import { now, snippet } from './util.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Tells reviewers about questions that have waited too long, again each day for up to two weeks. */
function remindReviewers(workspace: WorkspaceRow, at: number): void {
  const hours = workspaceSettings(workspace).reviewReminderHours;
  if (!hours) return;
  const questions = db
    .prepare(
      `SELECT m.id, m.channel_id, m.body FROM messages m
       JOIN channels c ON c.id=m.channel_id
       JOIN users u ON u.id=m.user_id
       WHERE c.workspace_id=? AND c.deleted_at IS NULL AND c.is_questions=1
         AND m.deleted_at IS NULL AND m.question_state='open'
         AND m.created_at <= ? AND m.created_at > ?
         AND (m.reminded_at IS NULL OR m.reminded_at <= ?)
         -- Staff posts in a question channel usually inform, unless they asked for a draft.
         AND ((u.role='member' AND u.can_review=0)
              OR EXISTS (SELECT 1 FROM ai_drafts d WHERE d.question_message_id=m.id))
       ORDER BY m.created_at`,
    )
    .all(workspace.id, at - hours * HOUR, at - 14 * DAY, at - DAY) as {
    id: string;
    channel_id: string;
    body: string;
  }[];
  if (!questions.length) return;

  // One notification per reviewer, however many questions are waiting.
  const waiting = new Map<string, typeof questions>();
  const reviewers = new Map<string, string[]>();
  for (const question of questions) {
    if (!reviewers.has(question.channel_id)) {
      const channel = getChannel(question.channel_id);
      reviewers.set(question.channel_id, channel ? reviewersForChannel(workspace.id, channel) : []);
    }
    for (const id of reviewers.get(question.channel_id)!) waiting.set(id, [...(waiting.get(id) ?? []), question]);
  }
  const mark = db.prepare('UPDATE messages SET reminded_at=? WHERE id=?');
  for (const question of questions) mark.run(at, question.id);
  for (const [userId, list] of waiting) {
    const oldest = list[0]!;
    createNotification({
      workspaceId: workspace.id,
      userId,
      kind: 'question_waiting',
      title:
        list.length === 1
          ? `A question has waited more than ${hours} ${hours === 1 ? 'hour' : 'hours'}`
          : `${list.length} questions have waited more than ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
      body: snippet(oldest.body, 160),
      channelId: oldest.channel_id,
      messageId: oldest.id,
      threadId: oldest.id,
    });
  }
}

function reportGaps(workspace: WorkspaceRow, at: number): void {
  const { gaps_reported_at: last } = db
    .prepare('SELECT gaps_reported_at FROM workspaces WHERE id=?')
    .get(workspace.id) as { gaps_reported_at: number | null };
  if (last && at - last < 7 * DAY) return;
  db.prepare('UPDATE workspaces SET gaps_reported_at=? WHERE id=?').run(at, workspace.id);
  if (!last) return;
  const gaps = listGaps(workspace.id, 7);
  if (!gaps.length) return;
  const admins = db
    .prepare("SELECT id FROM users WHERE workspace_id=? AND role='admin' AND disabled=0")
    .all(workspace.id) as { id: string }[];
  for (const { id } of admins) {
    createNotification({
      workspaceId: workspace.id,
      userId: id,
      kind: 'ai_gaps',
      title: `The AI struggled with ${gaps.length} ${gaps.length === 1 ? 'question' : 'questions'} this week`,
      body: 'See Settings → Quality for the list, and add class materials that answer them.',
    });
  }
}

export function runReminders(at = now()): void {
  const workspaces = db.prepare('SELECT * FROM workspaces WHERE disabled_at IS NULL').all() as unknown as WorkspaceRow[];
  for (const workspace of workspaces) {
    remindReviewers(workspace, at);
    reportGaps(workspace, at);
  }
}

let started = false;

export function startReminderScheduler(): void {
  if (started) return;
  started = true;
  const tick = () => {
    try {
      runReminders();
    } catch (error) {
      console.warn('[accord] reminders failed:', (error as Error).message);
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}
