import { db } from './db.js';
import { now } from './util.js';

export type GapReason = 'rejected' | 'not_helpful' | 'no_source' | 'failed';

export interface Gap {
  questionMessageId: string;
  channelId: string;
  channelName: string;
  question: string;
  reason: GapReason;
  createdAt: number;
}

/** Recent questions the AI could not answer well. They show which class materials are missing. */
export function listGaps(workspaceId: string, days: number): Gap[] {
  const rows = db
    .prepare(
      `SELECT d.question_message_id, d.channel_id, d.question_text, d.status, d.draft, d.reused_from, d.created_at,
              c.name AS channel_name,
              EXISTS (SELECT 1 FROM answer_feedback f WHERE f.message_id=d.published_message_id AND f.helpful=0) AS disliked
       FROM ai_drafts d
       JOIN messages m ON m.id=d.question_message_id AND m.deleted_at IS NULL
       JOIN channels c ON c.id=d.channel_id AND c.deleted_at IS NULL
       WHERE d.workspace_id=? AND d.created_at >= ? AND d.status != 'drafting'
       ORDER BY d.created_at DESC`,
    )
    .all(workspaceId, now() - days * 24 * 60 * 60_000) as {
    question_message_id: string;
    channel_id: string;
    question_text: string;
    status: string;
    draft: string;
    reused_from: string | null;
    created_at: number;
    channel_name: string;
    disliked: number;
  }[];

  const seen = new Set<string>();
  const gaps: Gap[] = [];
  for (const row of rows) {
    // Only the latest draft for a question counts.
    if (seen.has(row.question_message_id)) continue;
    seen.add(row.question_message_id);
    const reason: GapReason | null =
      row.status === 'failed'
        ? 'failed'
        : row.disliked
          ? 'not_helpful'
          : row.status === 'rejected'
            ? 'rejected'
            : !row.reused_from && !/\[[SWR]\d+\]/.test(row.draft)
              ? 'no_source'
              : null;
    if (!reason) continue;
    gaps.push({
      questionMessageId: row.question_message_id,
      channelId: row.channel_id,
      channelName: row.channel_name,
      question: row.question_text,
      reason,
      createdAt: row.created_at,
    });
  }
  return gaps;
}
