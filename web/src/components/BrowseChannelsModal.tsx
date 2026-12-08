import { useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useI18n } from '../i18n';
import { Modal } from './Modal';
import { Icon } from './Icon';

type BrowseChannel = {
  id: string;
  name: string;
  topic: string;
  memberCount: number;
  joined: boolean;
};

export function BrowseChannelsModal({
  onClose,
  onJoined,
  onNotice,
}: {
  onClose: () => void;
  onJoined: (channelId: string) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [channels, setChannels] = useState<BrowseChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ channels: BrowseChannel[] }>('/channels/browse')
      .then((result) => setChannels(result.channels))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function join(channel: BrowseChannel) {
    setBusy(channel.id);
    setError('');
    try {
      await api(`/channels/${channel.id}/join`, { method: 'POST' });
      onNotice(t('browse.joined', { channel: channel.name }), 'success');
      onJoined(channel.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy('');
    }
  }

  return (
    <Modal title={t('browse.title')} subtitle={t('browse.subtitle')} onClose={onClose} size="md">
      {loading ? (
        <div className="messages-loading"><span className="spinner" /> {t('common.loading')}</div>
      ) : (
        <div className="browse-list">
          {channels.map((channel) => (
            <div className="browse-row" key={channel.id}>
              <div className="browse-main">
                <strong><Icon name="hash" size={14} /> {channel.name}</strong>
                <span>{channel.topic || t('channel.noTopic')}</span>
                <small>{t('browse.members', { count: channel.memberCount })}</small>
              </div>
              <button
                className={`btn ${channel.joined ? 'btn-ghost' : 'btn-primary'} btn-small`}
                onClick={() => (channel.joined ? onJoined(channel.id) : void join(channel))}
                disabled={busy === channel.id}
              >
                {channel.joined ? t('browse.open') : t('browse.join')}
              </button>
            </div>
          ))}
          {!channels.length ? <p className="muted small">{t('browse.empty')}</p> : null}
        </div>
      )}
      {error ? <div className="form-error">{error}</div> : null}
    </Modal>
  );
}
