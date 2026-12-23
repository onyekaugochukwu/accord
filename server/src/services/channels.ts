import { db, type ChannelRow, type UserRow } from '../db.js';
import { safeJson } from '../util.js';
import { canAccessChannel, channelGroupIds, channelMemberIds } from '../access.js';

export interface ChannelListItem {
  id: string;
  name: string;
  type: 'channel' | 'dm';
  topic: string;
  isQuestions: boolean;
  isAnnouncements: boolean;
  aiAutoPublish: boolean;
  isTutor: boolean;
  isPrivate: boolean;
  groupIds: string[];
  kbScopes: string[];
  webSearch: 'default' | 'off' | 'on';
  webDomains: string[];
  webDailyLimit: number;
  createdBy: string | null;
  createdAt: number;
  starred: boolean;
  position: number;
  canInvite: boolean;
  unread: number;
  memberIds: string[];
  memberCount: number;
  displayName: string;
  avatar: string | null;
}

export function listChannelsForUser(workspaceId: string, userId: string): ChannelListItem[] {
  const channels = db
    .prepare('SELECT * FROM channels WHERE workspace_id=? AND deleted_at IS NULL ORDER BY created_at')
    .all(workspaceId) as unknown as ChannelRow[];

  const items: ChannelListItem[] = [];
  for (const channel of channels) {
    if (!canAccessChannel(channel, userId)) continue;
    const pref = db
      .prepare('SELECT starred,position,left_at FROM channel_prefs WHERE channel_id=? AND user_id=?')
      .get(channel.id, userId) as
      | { starred: number; position: number; left_at: number | null }
      | undefined;
    if (pref?.left_at) continue;
    const member = db
      .prepare('SELECT can_invite FROM channel_members WHERE channel_id=? AND user_id=?')
      .get(channel.id, userId) as { can_invite: number } | undefined;

    const unreadRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM messages m
         WHERE m.channel_id=? AND m.deleted_at IS NULL AND m.user_id != ?
           AND m.created_at > COALESCE(
             (SELECT last_read_at FROM channel_members WHERE channel_id=? AND user_id=?), 0)`,
      )
      .get(channel.id, userId, channel.id, userId) as { total: number };

    let memberIds: string[] = [];
    let displayName = channel.name;
    let avatar: string | null = null;

    if (channel.type === 'dm') {
      const members = db
        .prepare(
          `SELECT u.id, u.name, u.avatar, u.role FROM channel_members cm
           JOIN users u ON u.id = cm.user_id WHERE cm.channel_id=? ORDER BY u.name`,
        )
        .all(channel.id) as Pick<UserRow, 'id' | 'name' | 'avatar' | 'role'>[];
      memberIds = members.map((m) => m.id);
      const others = members.filter((m) => m.id !== userId);
      displayName = others.length ? others.map((m) => m.name).join(', ') : 'Just you';
      avatar = others[0]?.avatar ?? null;
    }

    items.push({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      topic: channel.topic,
      isQuestions: Boolean(channel.is_questions),
      isAnnouncements: Boolean(channel.is_announcements),
      aiAutoPublish: Boolean(channel.ai_auto_publish),
      isTutor: Boolean(channel.is_tutor),
      isPrivate: Boolean(channel.is_private),
      groupIds: channelGroupIds(channel.id),
      kbScopes: safeJson<string[]>(channel.kb_scopes, []),
      ...webRulesView(channel),
      createdBy: channel.created_by,
      createdAt: channel.created_at,
      starred: Boolean(pref?.starred),
      position: Number(pref?.position) || 0,
      canInvite:
        channel.type === 'channel' &&
        (Boolean(member?.can_invite) || channel.created_by === userId),
      unread: Number(unreadRow.total) || 0,
      memberIds,
      memberCount: channel.type === 'dm' ? memberIds.length : channelMemberIds(channel).length,
      displayName,
      avatar,
    });
  }

  return items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'channel' ? -1 : 1;
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    if (a.position !== b.position) return a.position - b.position;
    return a.displayName.localeCompare(b.displayName);
  });
}

/** Everyone in the workspace. Only admins get contact and security details. */
export function workspaceMembers(workspaceId: string, forAdmin: boolean) {
  const rows = db
    .prepare(
      `SELECT id, name, username, email, avatar, role, can_review, totp_enabled, email_verified, disabled, created_at FROM users
       WHERE workspace_id=? AND role != 'bot' AND deleted_at IS NULL ORDER BY role='admin' DESC, can_review DESC, name`,
    )
    .all(workspaceId) as unknown as {
    id: string;
    name: string;
    username: string;
    email: string;
    avatar: string;
    role: string;
    can_review: number;
    totp_enabled: number;
    email_verified: number;
    disabled: number;
    created_at: number;
  }[];
  if (!forAdmin) {
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      username: row.username,
      avatar: row.avatar,
      role: row.role,
      canReview: row.role === 'admin' || Boolean(row.can_review),
      disabled: row.disabled,
    }));
  }
  return rows.map((row) => ({
    ...row,
    canReview: row.role === 'admin' || Boolean(row.can_review),
    mfaEnabled: Boolean(row.totp_enabled),
    emailVerified: Boolean(row.email_verified),
  }));
}

/** A channel's web search rules, as the app shows them. */
export function webRulesView(channel: Pick<ChannelRow, 'web_search' | 'web_domains' | 'web_daily_limit'>) {
  return {
    webSearch: channel.web_search === 'on' || channel.web_search === 'off' ? channel.web_search : ('default' as const),
    webDomains: safeJson<string[]>(channel.web_domains, []),
    webDailyLimit: channel.web_daily_limit | 0,
  };
}
