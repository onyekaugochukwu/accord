import { useEffect, useState } from 'react';
import type { Channel, Message } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtRelative } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

export function PinsModal({
  channel,
  onClose,
  onJump,
  onOpenChannel,
}: {
  channel: Channel;
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
  onOpenChannel: (channelId: string) => void;
}) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ messages: Message[] }>(`/channels/${channel.id}/pins`)
      .then((result) => setMessages(result.messages))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [channel.id]);

  return (
    <Modal title={t('pins.title', { channel: channel.name })} onClose={onClose} size="md">
      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading"><span className="spinner" /> {t('pins.loading')}</div>
      ) : messages.length ? (
        <div className="pin-list">
          {messages.map((message) => (
            <button
              className="pin-row"
              key={message.id}
              onClick={() => {
                if (message.threadParentId) onJump(channel.id, message.threadParentId);
                else onOpenChannel(channel.id);
                onClose();
              }}
            >
              <span className="pin-icon"><Icon name="pin" size={15} /></span>
              <span className="pin-main">
                <span className="pin-author">
                  {message.author?.name ?? 'Unknown'} · {fmtRelative(message.createdAt)}
                </span>
                <span className="pin-body">{message.body.replace(/<@[a-zA-Z0-9-]+>/g, '@member').slice(0, 300)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty-state small">
          <Icon name="pin" size={26} />
          <p>{t('pins.empty')}</p>
        </div>
      )}
    </Modal>
  );
}
