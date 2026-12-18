import { useCallback, useEffect, useState } from 'react';
import type { Channel, User } from '../types';
import { api, errorMessage } from '../lib/api';
import { useI18n } from '../i18n';
import { Modal } from './Modal';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

export function ChannelOptionsModal({
  channel,
  users,
  me,
  isAdmin,
  onClose,
  onUpdated,
  onLeft,
  onDeleted,
  onNotice,
}: {
  channel: Channel;
  users: User[];
  me: User;
  isAdmin: boolean;
  onClose: () => void;
  onUpdated: (patch: Partial<Channel>) => void;
  onLeft: () => void;
  onDeleted: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const canInvite = isAdmin || (!channel.isPrivate && channel.canInvite);
  const [access, setAccess] = useState<{ id: string; access: 'admin' | 'invited' | 'group' }[] | null>(null);
  const showAccess = isAdmin && channel.isPrivate;
  const candidates = users.filter(
    (user) =>
      user.role !== 'bot' &&
      !user.disabled &&
      user.id !== me.id &&
      !channel.memberIds.includes(user.id) &&
      !(showAccess && access?.some((entry) => entry.id === user.id)),
  );

  const loadAccess = useCallback(async () => {
    if (!showAccess) return;
    try {
      const result = await api<{ members: { id: string; access: 'admin' | 'invited' | 'group' }[] }>(
        `/channels/${channel.id}/members`,
      );
      setAccess(result.members);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [channel.id, showAccess]);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  async function removeAccess(user: User) {
    if (!window.confirm(t('channel.removeConfirm', { name: user.name, channel: channel.name }))) return;
    setBusy('remove-member');
    setError('');
    try {
      const result = await api<{ stillHasAccess: boolean }>(`/channels/${channel.id}/members/${user.id}`, {
        method: 'DELETE',
      });
      await loadAccess();
      onNotice(
        t(result.stillHasAccess ? 'channel.stillInGroup' : 'channel.removed', { name: user.name }),
        result.stillHasAccess ? 'warn' : 'success',
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function star() {
    setBusy('star');
    setError('');
    try {
      const result = await api<{ starred: boolean }>(`/channels/${channel.id}/star`, { method: 'POST' });
      onUpdated({ starred: result.starred });
      onNotice(result.starred ? t('channel.starred') : t('channel.unstarred'), 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function move(direction: 'up' | 'down') {
    setBusy(direction);
    setError('');
    try {
      await api(`/channels/${channel.id}/move`, { method: 'POST', body: { direction } });
      onUpdated({});
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function togglePrivacy() {
    const makingPrivate = !channel.isPrivate;
    if (
      makingPrivate &&
      !window.confirm(t('channel.privateWarning'))
    ) {
      return;
    }
    setBusy('privacy');
    setError('');
    try {
      const result = await api<{ channel: Partial<Channel> }>(`/channels/${channel.id}`, {
        method: 'PATCH',
        body: { isPrivate: makingPrivate, groupIds: channel.groupIds },
      });
      onUpdated(result.channel);
      onNotice(makingPrivate ? t('channel.nowPrivate') : t('channel.nowPublic'), 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function invite() {
    if (!selected.length) return;
    setBusy('invite');
    setError('');
    try {
      await api(`/channels/${channel.id}/members`, {
        method: 'POST',
        body: { userIds: selected },
      });
      setSelected([]);
      onUpdated({});
      await loadAccess();
      onNotice(t('channel.invited'), 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function leave() {
    if (!window.confirm(t('channel.leaveConfirm'))) return;
    setBusy('leave');
    try {
      await api(`/channels/${channel.id}/leave`, { method: 'POST' });
      onLeft();
    } catch (err) {
      setError(errorMessage(err));
      setBusy('');
    }
  }

  async function remove() {
    const confirmation = window.prompt(t('channel.deleteConfirm', { channel: channel.name }));
    if (confirmation === null) return;
    if (confirmation.trim() !== channel.name) {
      setError(t('channel.deleteNameMismatch'));
      return;
    }
    setBusy('delete');
    setError('');
    try {
      await api(`/channels/${channel.id}`, { method: 'DELETE' });
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
      setBusy('');
    }
  }

  return (
    <Modal title={t('channel.optionsTitle', { channel: channel.name })} onClose={onClose} size="md">
      <div className="channel-options">
        <div className="channel-option">
          <div>
            <strong>{channel.starred ? t('channel.unstar') : t('channel.star')}</strong>
            <small>{t('channel.starHelp')}</small>
          </div>
          <button className="btn btn-ghost btn-small" onClick={() => void star()} disabled={Boolean(busy)}>
            <Icon name="star" size={15} /> {channel.starred ? t('channel.unstar') : t('channel.star')}
          </button>
        </div>

        <div className="channel-option">
          <div>
            <strong>{t('channel.move')}</strong>
            <small>{t('channel.moveHelp')}</small>
          </div>
          <div className="group-actions">
            <button className="btn btn-ghost btn-small" onClick={() => void move('up')} disabled={Boolean(busy)}>
              <Icon name="chevron" size={14} className="up" /> {t('channel.moveUp')}
            </button>
            <button className="btn btn-ghost btn-small" onClick={() => void move('down')} disabled={Boolean(busy)}>
              <Icon name="chevron" size={14} /> {t('channel.moveDown')}
            </button>
          </div>
        </div>

        {showAccess && access ? (
          <div className="rules-box">
            <h4>{t('channel.whoHasAccess', { count: access.length })}</h4>
            <div className="access-list">
              {access.map((entry) => {
                const user = users.find((candidate) => candidate.id === entry.id);
                if (!user) return null;
                return (
                  <div className="access-row" key={entry.id}>
                    <Avatar name={user.name} avatar={user.avatar} size={24} />
                    <span>{user.name} <span className="handle">@{user.username}</span></span>
                    <span className="muted small">{t(`channel.access.${entry.access}`)}</span>
                    {entry.access === 'invited' ? (
                      <button className="btn btn-ghost btn-small" onClick={() => void removeAccess(user)} disabled={Boolean(busy)}>
                        {t('channel.removeAccess')}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {channel.isPrivate && !isAdmin ? (
          <p className="muted small">{t('channel.privateInviteAdminOnly')}</p>
        ) : canInvite ? (
          <div className="rules-box">
            <h4>{t('channel.invitePeople')}</h4>
            <p className="muted small">{t('channel.inviteHelp')}</p>
            {candidates.length ? (
              <div className="member-pick-list">
                {candidates.map((user) => (
                  <label className={`member-pick ${selected.includes(user.id) ? 'on' : ''}`} key={user.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(user.id)}
                      onChange={() =>
                        setSelected((current) =>
                          current.includes(user.id)
                            ? current.filter((id) => id !== user.id)
                            : [...current, user.id],
                        )
                      }
                    />
                    <Avatar name={user.name} avatar={user.avatar} size={28} />
                    <span className="member-pick-name">{user.name} <span className="handle">@{user.username}</span></span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted small">{t('channel.noInviteCandidates')}</p>
            )}
            <div className="form-actions">
              <button className="btn btn-primary btn-small" onClick={() => void invite()} disabled={Boolean(busy) || !selected.length}>
                {t('channel.invite')}
              </button>
            </div>
          </div>
        ) : null}

        {isAdmin ? (
          <div className="channel-option">
            <div>
              <strong>{channel.isPrivate ? t('channel.makePublic') : t('channel.makePrivate')}</strong>
              <small>{channel.isPrivate ? t('channel.makePublicHelp') : t('channel.makePrivateHelp')}</small>
            </div>
            <button className="btn btn-ghost btn-small" onClick={() => void togglePrivacy()} disabled={Boolean(busy)}>
              <Icon name={channel.isPrivate ? 'users' : 'lock'} size={15} />
              {channel.isPrivate ? t('channel.makePublic') : t('channel.makePrivate')}
            </button>
          </div>
        ) : null}

        {error ? <div className="form-error">{error}</div> : null}

        <div className="rules-box danger-zone">
          <h4>{t('channel.dangerZone')}</h4>
          <div className="channel-option">
            <div>
              <strong>{t('channel.leave')}</strong>
              <small>{t('channel.leaveHelp')}</small>
            </div>
            <button className="btn btn-danger-ghost btn-small" onClick={() => void leave()} disabled={Boolean(busy)}>
              {t('channel.leave')}
            </button>
          </div>
          {isAdmin ? (
            <div className="channel-option">
              <div>
                <strong>{t('channel.delete')}</strong>
                <small>{t('channel.deleteHelp')}</small>
              </div>
              <button className="btn btn-danger-ghost btn-small" onClick={() => void remove()} disabled={Boolean(busy)}>
                {t('channel.delete')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
