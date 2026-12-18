import { useEffect, useState } from 'react';
import type { AppNotification } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtRelative } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

export function NotificationsModal({
  onClose,
  onJump,
  onOpenChannel,
  onRead,
}: {
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
  onOpenChannel: (channelId: string) => void;
  onRead: () => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await api<{ notifications: AppNotification[]; unreadCount: number }>(
        '/notifications',
      );
      setItems(result.notifications);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function markAll() {
    await api('/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? Date.now() })));
    onRead();
  }

  async function open(item: AppNotification) {
    if (!item.readAt) {
      await api(`/notifications/${item.id}/read`, { method: 'POST' }).catch(() => undefined);
      setItems((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, readAt: Date.now() } : entry)),
      );
      onRead();
    }
    if (item.channelId) {
      if (item.threadId) onJump(item.channelId, item.threadId);
      else onOpenChannel(item.channelId);
      onClose();
    }
  }

  return (
    <Modal
      title={t('notifications.title')}
      subtitle={t('notifications.subtitle')}
      onClose={onClose}
      size="md"
    >
      <div className="notification-head">
        <span className="muted small">{items.filter((item) => !item.readAt).length} unread</span>
        <button className="link-btn" onClick={() => void markAll()}>{t('notifications.markAll')}</button>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading"><span className="spinner" /> {t('common.loading')}</div>
      ) : items.length ? (
        <div className="notification-list">
          {items.map((item) => (
            <button
              className={`notification-row ${item.readAt ? '' : 'unread'}`}
              key={item.id}
              onClick={() => void open(item)}
            >
              <span className="notification-dot" />
              <span className="notification-main">
                <span className="notification-title">{item.title}</span>
                {item.body ? <span className="notification-body">{item.body}</span> : null}
                <span className="notification-time">
                  {item.channelName ? `#${item.channelName} · ` : ''}
                  {fmtRelative(item.createdAt)}
                </span>
              </span>
              {['ai_draft', 'question', 'question_waiting', 'ai_gaps'].includes(item.kind) ? (
                <Icon name="inbox" size={16} />
              ) : null}
            </button>
          ))}
        </div>
      ) : (
        <div className="empty-state small">
          <Icon name="bell" size={26} />
          <p>{t('notifications.caughtUp')}</p>
        </div>
      )}
    </Modal>
  );
}
