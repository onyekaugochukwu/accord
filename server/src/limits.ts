import { db, type WorkspaceRow, type WorkspaceSettings } from './db.js';
import { now, stripMentions } from './util.js';

export interface AiAllowance {
  allowed: boolean;
  reason?: 'paused' | 'rate' | 'chars' | 'budget';
  notice?: string;
  requestsUsed: number;
  requestLimit: number;
  tokensUsed: number;
  tokenBudget: number;
}

export function utcDayStart(): number {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

export function tokensUsedToday(workspaceId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS total FROM ai_usage
       WHERE workspace_id=? AND created_at >= ?`,
    )
    .get(workspaceId, utcDayStart()) as { total: number };
  return Number(row.total) || 0;
}

export function requestsInWindow(
  workspaceId: string,
  userId: string,
  windowMinutes: number,
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total FROM ai_drafts
       WHERE workspace_id=? AND requested_by=? AND created_at >= ?`,
    )
    .get(workspaceId, userId, now() - windowMinutes * 60_000) as { total: number };
  return Number(row.total) || 0;
}

export function checkAiAllowance(
  workspace: WorkspaceRow,
  settings: WorkspaceSettings,
  userId: string,
  questionText: string,
): AiAllowance {
  const requestsUsed = requestsInWindow(workspace.id, userId, settings.rateLimitWindowMinutes);
  const tokensUsed = tokensUsedToday(workspace.id);
  const base = {
    requestsUsed,
    requestLimit: settings.rateLimitCount,
    tokensUsed,
    tokenBudget: settings.dailyTokenBudget,
  };

  if (settings.aiPaused) {
    return {
      ...base,
      allowed: false,
      reason: 'paused',
      notice: 'The AI assistant is paused by an admin. Your question is posted for human review.',
    };
  }

  const length = stripMentions(questionText).length;
  if (length > settings.maxQuestionChars) {
    return {
      ...base,
      allowed: false,
      reason: 'chars',
      notice: `Your question is ${length.toLocaleString()} characters; AI triage is limited to ${settings.maxQuestionChars.toLocaleString()}. It has been posted for human review, but the AI assistant was not triggered.`,
    };
  }

  if (settings.rateLimitCount > 0 && requestsUsed >= settings.rateLimitCount) {
    return {
      ...base,
      allowed: false,
      reason: 'rate',
      notice: `AI triage quota reached (${settings.rateLimitCount} per ${settings.rateLimitWindowMinutes} min). Your question is posted for human review, but the AI assistant was not triggered.`,
    };
  }

  if (settings.dailyTokenBudget > 0 && tokensUsed >= settings.dailyTokenBudget) {
    return {
      ...base,
      allowed: false,
      reason: 'budget',
      notice:
        'The workspace AI budget for today is exhausted. Your question is posted for human review, but the AI assistant was not triggered.',
    };
  }

  return { ...base, allowed: true };
}

export function recordUsage(input: {
  workspaceId: string;
  userId: string;
  draftId: string;
  kind: 'chat' | 'embedding';
  tokensIn: number;
  tokensOut: number;
}): void {
  db.prepare(
    `INSERT INTO ai_usage (id,workspace_id,user_id,draft_id,kind,tokens_in,tokens_out,created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    crypto.randomUUID(),
    input.workspaceId,
    input.userId,
    input.draftId,
    input.kind,
    Math.max(0, Math.round(input.tokensIn)),
    Math.max(0, Math.round(input.tokensOut)),
    now(),
  );
}
