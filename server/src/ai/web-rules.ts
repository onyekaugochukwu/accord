// Web search rules in use: a channel's own, or the tutor's. See websearch.ts for the decision.
import { db, type ChannelRow } from '../db.js';
import { getProviderConfig, type ProviderConfig } from './providers.js';
import { cleanDomains, webSearchFor, type WebSearchRules } from './websearch.js';
import { now, safeJson } from '../util.js';

const DAY = 24 * 60 * 60_000;

export function channelWebRules(channel: ChannelRow): WebSearchRules {
  const mode = channel.web_search === 'on' || channel.web_search === 'off' ? channel.web_search : 'default';
  return { mode, domains: cleanDomains(safeJson(channel.web_domains, [])), dailyLimit: Math.max(0, channel.web_daily_limit | 0) };
}

/** Web searches made for answers in this channel (for the tutor: this student's chat) in the last 24 hours. */
export function searchesToday(channelId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM web_search_log WHERE channel_id=? AND created_at>?').get(channelId, now() - DAY) as { n: number }).n;
}

/** The search set-up for one answer, counting the search if one will be made. Null means: answer from the course material only. */
export function webSearchForAnswer(workspaceId: string, channelId: string, userId: string | null, rules: WebSearchRules): ProviderConfig | null {
  const { config } = webSearchFor(getProviderConfig(workspaceId, 'search'), rules, rules.dailyLimit ? searchesToday(channelId) : 0);
  if (config) {
    db.prepare('INSERT INTO web_search_log (workspace_id,channel_id,user_id,created_at) VALUES (?,?,?,?)').run(workspaceId, channelId, userId, now());
    pruneWebSearchLog();
  }
  return config;
}

/** Old entries aren't needed: the caps look back 24 hours. */
function pruneWebSearchLog(): void {
  db.prepare('DELETE FROM web_search_log WHERE created_at<?').run(now() - 2 * DAY);
}
