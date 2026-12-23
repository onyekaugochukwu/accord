import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { anyTopicOn, currentPushState, subscribeToPush, turnOnTopics, type Delivery, type PushState } from '../lib/notify';
import { isIos, isStandalone, openInstallGuide } from '../lib/install';
import type { NotificationPreferences, User } from '../types';
import { Icon } from './Icon';

/** Asks a new member to be told about answers outside the app, since both ways are off until they agree. */
export function NotificationPrompt({ me, emailAvailable }: { me: User; emailAvailable: boolean }) {
  const { t } = useI18n();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [push, setPush] = useState<PushState>('unsupported');
  const [busy, setBusy] = useState<Delivery | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ preferences: NotificationPreferences }>('/me/notification-preferences')
      .then((result) => setPrefs(result.preferences))
      .catch(() => undefined);
    void currentPushState().then(setPush);
  }, []);

  async function turnOn(by: Delivery) {
    setBusy(by);
    setError('');
    try {
      if (by === 'push') {
        const state = await subscribeToPush();
        setPush(state);
        if (state !== 'on') return;
      }
      setPrefs(await turnOnTopics(by, me));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const iphoneNeedsInstall = push === 'unsupported' && isIos() && !isStandalone();
  if (!prefs || (!emailAvailable && push === 'unsupported' && !iphoneNeedsInstall)) return null;
  const choice = (by: Delivery, on: boolean) =>
    on ? (
      <span className="notify-on" key={by}>
        <Icon name="check" size={15} /> {t(`notify.${by}On`)}
      </span>
    ) : (
      <button type="button" className="btn btn-ghost" key={by} disabled={busy !== null} onClick={() => void turnOn(by)}>
        {t(`notify.${by}`)}
      </button>
    );
  return (
    <section className="notify-prompt">
      <strong>
        <Icon name="bell" size={16} /> {t('notify.title')}
      </strong>
      <p>{t('notify.body')}</p>
      <div className="notify-choices">
        {emailAvailable ? choice('email', anyTopicOn(prefs, 'email')) : null}
        {push === 'on' || push === 'off' ? choice('push', push === 'on' && anyTopicOn(prefs, 'push')) : null}
      </div>
      {push === 'denied' ? <p className="muted small">{t('notify.denied')}</p> : null}
      {iphoneNeedsInstall ? (
        <p className="muted small">
          {t('install.notifyIos')}{' '}
          <button type="button" className="link-btn" onClick={openInstallGuide}>{t('install.showHow')}</button>
        </p>
      ) : null}
      {error ? <div className="form-error">{error}</div> : null}
    </section>
  );
}
