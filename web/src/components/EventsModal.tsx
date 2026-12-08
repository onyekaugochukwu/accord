import { useEffect, useState } from 'react';
import type { CalendarEvent } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtDateLabel, fmtTime } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

function toLocalInput(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function EventsModal({
  canReview,
  isAdmin,
  onClose,
  onNotice,
}: {
  canReview: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [start, setStart] = useState(toLocalInput(Date.now() + 24 * 60 * 60_000));
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const result = await api<{ events: CalendarEvent[] }>('/events');
      setEvents(result.events);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/events', {
        body: {
          title,
          description,
          startAt: new Date(start).getTime(),
          endAt: end ? new Date(end).getTime() : null,
          location,
          url,
          channelId: null,
        },
      });
      setTitle('');
      setDescription('');
      setLocation('');
      setUrl('');
      setShowForm(false);
      await load();
      onNotice('Event created.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: CalendarEvent) {
    if (!window.confirm(`Delete “${event.title}”?`)) return;
    try {
      await api(`/events/${event.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  const now = Date.now();
  const upcoming = events.filter((event) => event.startAt >= now).sort((a, b) => a.startAt - b.startAt);
  const past = events.filter((event) => event.startAt < now).sort((a, b) => b.startAt - a.startAt);

  function renderEvent(event: CalendarEvent) {
    return (
      <div className="event-row" key={event.id}>
        <div className="event-date">
          <span>{new Date(event.startAt).toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}</span>
          <strong>{new Date(event.startAt).getDate()}</strong>
        </div>
        <div className="event-main">
          <strong>{event.title}</strong>
          <div className="muted small">
            {fmtDateLabel(event.startAt)} · {fmtTime(event.startAt)}
            {event.endAt ? `–${fmtTime(event.endAt)}` : ''}
            {event.location ? ` · ${event.location}` : ''}
          </div>
          {event.description ? <p className="event-desc">{event.description}</p> : null}
          {event.url ? (
            <a className="event-link" href={event.url} target="_blank" rel="noreferrer noopener">
              <Icon name="link" size={12} /> Join / details
            </a>
          ) : null}
        </div>
        {(isAdmin || canReview) ? (
          <button className="icon-btn danger" onClick={() => void remove(event)} title={t('events.delete')}>
            <Icon name="trash" size={15} />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <Modal title={t('events.title')} subtitle={t('events.subtitle')} onClose={onClose} size="lg">
      {canReview ? (
        <div className="event-actions">
          <button className="btn btn-primary btn-small" onClick={() => setShowForm((open) => !open)}>
            {showForm ? t('events.closeForm') : t('events.new')}
          </button>
        </div>
      ) : null}
      {showForm ? (
        <form className="rules-box stack" onSubmit={create}>
          <div className="form-grid">
            <label className="field span-2">
              <span>{t('events.titleField')}</span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} required />
            </label>
            <label className="field">
              <span>{t('events.starts')}</span>
              <input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} required />
            </label>
            <label className="field">
              <span>{t('events.ends')}</span>
              <input type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} />
            </label>
            <label className="field">
              <span>{t('events.location')}</span>
              <input value={location} onChange={(event) => setLocation(event.target.value)} placeholder={t('events.locationPlaceholder')} />
            </label>
            <label className="field">
              <span>{t('events.link')}</span>
              <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" />
            </label>
            <label className="field span-2">
              <span>{t('events.description')}</span>
              <textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
          </div>
          {error ? <div className="form-error">{error}</div> : null}
          <div className="form-actions">
            <button className="btn btn-primary" disabled={busy || !title.trim()}>
              {busy ? t('events.creating') : t('events.create')}
            </button>
          </div>
        </form>
      ) : null}
      {error && !showForm ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading"><span className="spinner" /> {t('events.loading')}</div>
      ) : (
        <div className="events-layout">
          <div>
            <div className="kb-section-head"><h3>{t('events.upcoming')}</h3></div>
            {upcoming.length ? upcoming.map(renderEvent) : <p className="muted small">{t('events.empty')}</p>}
          </div>
          {past.length ? (
            <div>
              <div className="kb-section-head"><h3>{t('events.past')}</h3></div>
              {past.slice(0, 20).map(renderEvent)}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
