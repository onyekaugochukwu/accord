import { db, getChannel, getUserById, type ChannelRow } from './db.js';
import { safeJson } from './util.js';

export function canUseBroadcastMentions(
  user: { role: string; can_review?: number | boolean; canReview?: boolean },
  settings: { broadcastMentionPermission: 'admins' | 'moderators' | 'members' },
): boolean {
  if (user.role === 'admin') return true;
  if (settings.broadcastMentionPermission === 'members') return true;
  if (settings.broadcastMentionPermission === 'moderators') {
    return Boolean(user.can_review ?? user.canReview);
  }
  return false;
}

export function isReviewerRole(role: string | undefined, canReview: boolean | number | undefined): boolean {
  return role === 'admin' || Boolean(canReview);
}

export function canAccessChannel(channel: ChannelRow, userId: string): boolean {
  if (channel.type === 'dm') {
    // Staff can read and answer every tutor chat. Students are told so in the chat.
    if (channel.is_tutor) {
      const viewer = getUserById(userId);
      if (viewer && !viewer.disabled && (viewer.role === 'admin' || viewer.can_review)) return true;
    }
    return Boolean(
      db
        .prepare('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=?')
        .get(channel.id, userId),
    );
  }
  const user = getUserById(userId);
  if (!user || user.disabled) return false;
  if (user.role === 'admin') return true;
  const pref = db
    .prepare('SELECT left_at FROM channel_prefs WHERE channel_id=? AND user_id=?')
    .get(channel.id, userId) as { left_at: number | null } | undefined;
  if (pref?.left_at) return false;
  if (!channel.is_private) return true;
  if (
    db
      .prepare('SELECT 1 FROM channel_members WHERE channel_id=? AND user_id=? AND invited=1')
      .get(channel.id, userId)
  ) {
    return true;
  }
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM channel_groups cg
         JOIN group_members gm ON gm.group_id = cg.group_id
         WHERE cg.channel_id=? AND gm.user_id=?`,
      )
      .get(channel.id, userId),
  );
}

export function accessibleChannelIds(workspaceId: string, userId: string): string[] {
  const channels = db
    .prepare('SELECT * FROM channels WHERE workspace_id=? AND deleted_at IS NULL')
    .all(workspaceId) as unknown as ChannelRow[];
  return channels.filter((channel) => canAccessChannel(channel, userId)).map((channel) => channel.id);
}

export function channelMemberIds(channel: ChannelRow): string[] {
  if (channel.type === 'dm') {
    return (
      db
        .prepare('SELECT user_id FROM channel_members WHERE channel_id=?')
        .all(channel.id) as { user_id: string }[]
    ).map((row) => row.user_id);
  }
  if (!channel.is_private) {
    return (
      db
        .prepare(
          `SELECT id FROM users u WHERE u.workspace_id=? AND u.role != 'bot' AND u.disabled=0
             AND NOT EXISTS (SELECT 1 FROM channel_prefs p
               WHERE p.channel_id=? AND p.user_id=u.id AND p.left_at IS NOT NULL)`,
        )
        .all(channel.workspace_id, channel.id) as { id: string }[]
    ).map((row) => row.id);
  }

  const ids = new Set<string>();
  const admins = db
    .prepare("SELECT id FROM users WHERE workspace_id=? AND role='admin' AND disabled=0")
    .all(channel.workspace_id) as { id: string }[];
  for (const admin of admins) ids.add(admin.id);
  const direct = db
    .prepare(
      `SELECT cm.user_id FROM channel_members cm
       WHERE cm.channel_id=? AND cm.invited=1
         AND NOT EXISTS (SELECT 1 FROM channel_prefs p
           WHERE p.channel_id=cm.channel_id AND p.user_id=cm.user_id AND p.left_at IS NOT NULL)`,
    )
    .all(channel.id) as { user_id: string }[];
  for (const row of direct) ids.add(row.user_id);
  const groupMembers = db
    .prepare(
      `SELECT gm.user_id FROM channel_groups cg
       JOIN group_members gm ON gm.group_id = cg.group_id
       WHERE cg.channel_id=?`,
    )
    .all(channel.id) as { user_id: string }[];
  for (const row of groupMembers) ids.add(row.user_id);
  return [...ids];
}

export function reviewersForChannel(workspaceId: string, channel: ChannelRow): string[] {
  const reviewers = db
    .prepare(
      "SELECT id, role, can_review FROM users WHERE workspace_id=? AND disabled=0 AND (role='admin' OR can_review=1)",
    )
    .all(workspaceId) as { id: string; role: string; can_review: number }[];
  return reviewers
    .filter((user) => user.role === 'admin' || canAccessChannel(channel, user.id))
    .map((user) => user.id);
}

export function reviewerIds(workspaceId: string): string[] {
  return (
    db
      .prepare(
        "SELECT id FROM users WHERE workspace_id=? AND disabled=0 AND (role='admin' OR can_review=1)",
      )
      .all(workspaceId) as { id: string }[]
  ).map((row) => row.id);
}

export function channelFromId(channelId: string): ChannelRow | undefined {
  return getChannel(channelId);
}

export function groupChannelIds(groupId: string): string[] {
  return (
    db
      .prepare('SELECT channel_id FROM channel_groups WHERE group_id=?')
      .all(groupId) as { channel_id: string }[]
  ).map((row) => row.channel_id);
}

export function channelGroupIds(channelId: string): string[] {
  return (
    db
      .prepare('SELECT group_id FROM channel_groups WHERE channel_id=?')
      .all(channelId) as { group_id: string }[]
  ).map((row) => row.group_id);
}
