import { useEffect, useMemo, useState } from 'react';
import type { Channel, User } from '../types';
import { api, errorMessage } from '../lib/api';
import { useI18n } from '../i18n';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { Modal } from './Modal';

type Access = 'admin' | 'invited' | 'group';

/** Who is in a channel. Anyone in the channel can see it; admins also see how each person got access. */
export function MembersModal({
  channel,
  users,
  me,
  isAdmin,
  onClose,
  onMessage,
  onManage,
}: {
  channel: Channel;
  users: User[];
  me: User;
  isAdmin: boolean;
  onClose: () => void;
  /** Open a direct message with this person. */
  onMessage: (user: User) => void;
  /** Open channel options (invite or remove people). */
  onManage: () => void;
}) {
  const { t } = useI18n();
  const [members, setMembers] = useState<{ id: string; access?: Access }[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    api<{ members: { id: string; access?: Access }[] }>(`/channels/${channel.id}/members`)
      .then((result) => setMembers(result.members))
      .catch((err) => setError(errorMessage(err)));
  }, [channel.id]);

  const rows = useMemo(() => {
    const byId = new Map(users.map((user) => [user.id, user]));
    const q = query.trim().toLowerCase();
    return (members ?? [])
      .map((m) => ({ user: byId.get(m.id), access: m.access }))
      .filter((row): row is { user: User; access: Access | undefined } => Boolean(row.user && !row.user.disabled && row.user.role !== 'bot'))
      .filter(({ user }) => !q || user.name.toLowerCase().includes(q) || (user.username ?? '').toLowerCase().includes(q))
      .sort((a, b) => Number(b.user.id === me.id) - Number(a.user.id === me.id) || a.user.name.localeCompare(b.user.name));
  }, [members, users, query, me.id]);

  const canManage = isAdmin || (!channel.isPrivate && channel.canInvite);
  const accessLabel: Record<Access, string> = {
    admin: t('members.accessAdmin'),
    invited: t('members.accessInvited'),
    group: t('members.accessGroup'),
  };

  return (
    <Modal title={t('members.title', { channel: channel.name })} onClose={onClose} size="md">
      <p className="muted small members-privacy">
        <Icon name={channel.isPrivate ? 'lock' : 'hash'} size={14} />{' '}
        {channel.isPrivate ? t('members.privateNote') : t('members.publicNote')}
      </p>
      {error ? <div className="form-error">{error}</div> : null}
      {members === null && !error ? (
        <div className="messages-loading"><span className="spinner" /> {t('members.loading')}</div>
      ) : null}
      {members ? (
        <>
          {members.length > 8 ? (
            <input
              className="members-search"
              type="search"
              placeholder={t('members.search', { count: members.length })}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoFocus
            />
          ) : null}
          <ul className="members-list" aria-label={t('members.title', { channel: channel.name })}>
            {rows.map(({ user, access }) => (
              <li key={user.id} className="members-row">
                <Avatar name={user.name} avatar={user.avatar} size={32} />
                <span className="members-name">
                  <strong>{user.name}</strong>
                  {user.id === me.id ? <span className="muted"> {t('members.you')}</span> : null}
                  {user.username ? <span className="muted small"> @{user.username}</span> : null}
                </span>
                {user.role === 'admin' ? <span className="key-badge">{t('members.admin')}</span>
                  : user.canReview ? <span className="key-badge">{t('members.staff')}</span> : null}
                {access && access !== 'admin' && channel.isPrivate ? <span className="muted small members-access">{accessLabel[access]}</span> : null}
                {user.id !== me.id ? (
                  <button className="icon-btn" onClick={() => onMessage(user)} title={t('members.message', { name: user.name })} aria-label={t('members.message', { name: user.name })}>
                    <Icon name="mail" size={16} />
                  </button>
                ) : null}
              </li>
            ))}
            {!rows.length ? <li className="muted small">{t('members.none')}</li> : null}
          </ul>
        </>
      ) : null}
      {canManage ? (
        <div className="form-actions">
          <button className="btn btn-primary btn-small" onClick={onManage}>
            <Icon name="users" size={15} /> {channel.isPrivate && isAdmin ? t('members.manage') : t('members.add')}
          </button>
        </div>
      ) : channel.isPrivate ? (
        <p className="muted small">{t('members.askAdmin')}</p>
      ) : null}
    </Modal>
  );
}
