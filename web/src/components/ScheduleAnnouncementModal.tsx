import { useEffect, useState } from 'react';
import type { Channel, ScheduledAnnouncement } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

function toLocalInput(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ScheduleAnnouncementModal({
  channel,
  onClose,
  onNotice,
}: {
  channel: Channel;
  onClose: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [body, setBody] = useState('');
  const [when, setWhen] = useState(toLocalInput(Date.now() + 30 * 60_000));
  const [scheduled, setScheduled] = useState<ScheduledAnnouncement[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    try {
      const result = await api<{ scheduled: ScheduledAnnouncement[] }>(
        `/channels/${channel.id}/announcements/scheduled`,
      );
      setScheduled(result.scheduled);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    void load();
  }, [channel.id]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim() || !when) return;
    setBusy(true);
    setError('');
    try {
      await api(`/channels/${channel.id}/announcements/schedule`, {
        body: { body: body.trim(), scheduledAt: new Date(when).getTime() },
      });
      setBody('');
      await load();
      onNotice('Announcement scheduled.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    try {
      await api(`/channels/${channel.id}/announcements/scheduled/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  return (
    <Modal title={t('schedule.title')} subtitle={t('schedule.subtitle', { channel: channel.name })} onClose={onClose} size="md">
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>{t('schedule.announcement')}</span>
          <textarea rows={4} value={body} onChange={(event) => setBody(event.target.value)} required />
        </label>
        <label className="field">
          <span>{t('schedule.sendAt')}</span>
          <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} required />
        </label>
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy || !body.trim()}>
            {busy ? 'Scheduling…' : 'Schedule'}
          </button>
        </div>
      </form>
      <div className="scheduled-list">
        <div className="kb-section-head">
          <h3>{t('schedule.pending')}</h3>
          <span className="muted small">{scheduled.length}</span>
        </div>
        {scheduled.length ? (
          scheduled.map((item) => (
            <div className="scheduled-row" key={item.id}>
              <span className="scheduled-icon"><Icon name="clock" size={15} /></span>
              <span className="scheduled-main">
                <span>{item.body.slice(0, 180)}</span>
                <span className="muted small">{fmtTime(item.scheduledAt)}</span>
              </span>
              <button className="btn btn-ghost btn-small" onClick={() => void cancel(item.id)}>{t('common.cancel')}</button>
            </div>
          ))
        ) : (
          <p className="muted small">{t('schedule.noPending')}</p>
        )}
      </div>
    </Modal>
  );
}
