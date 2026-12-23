import { useI18n } from '../i18n';
import { dismissCard, promptInstall, type InstallWay } from '../lib/install';
import { Icon } from './Icon';
import { Modal } from './Modal';

/** iOS's Share symbol, so people can find the button. */
function ShareGlyph() {
  return (
    <svg className="share-glyph" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12" /><path d="M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

function IosSteps({ browser }: { browser: 'safari' | 'other' }) {
  const { t } = useI18n();
  return (
    <ol className="install-steps">
      <li>
        {browser === 'safari' ? t('install.iosStep1Safari') : t('install.iosStep1Other')} <ShareGlyph />
      </li>
      <li>{t('install.iosStep2')}</li>
      <li>{t('install.iosStep3')}</li>
    </ol>
  );
}

/** The small card shown once on phones, a little after sign-in. */
export function InstallCard({ way, iosBrowser, onClose }: {
  way: InstallWay; iosBrowser: 'safari' | 'other'; onClose: () => void;
}) {
  const { t } = useI18n();
  const later = () => { dismissCard(); onClose(); };
  return (
    <section className="install-card" role="dialog" aria-label={t('install.title')}>
      <div className="install-card-head">
        <span className="install-icon"><Icon name="download" size={18} /></span>
        <strong>{t('install.title')}</strong>
        <button className="icon-btn" onClick={later} aria-label={t('install.notNow')}><Icon name="close" size={16} /></button>
      </div>
      <p>{way === 'ios' ? t('install.cardIos') : t('install.card')}</p>
      {way === 'ios' ? <IosSteps browser={iosBrowser} /> : null}
      <div className="install-card-actions">
        {way === 'prompt' ? (
          <button className="btn btn-primary btn-small" onClick={async () => { dismissCard(); onClose(); await promptInstall(); }}>
            {t('install.button')}
          </button>
        ) : (
          <button className="btn btn-primary btn-small" onClick={later}>{t('install.gotIt')}</button>
        )}
        {way === 'prompt' ? <button className="btn btn-ghost btn-small" onClick={later}>{t('install.notNow')}</button> : null}
      </div>
      {way === 'ios' ? null : <p className="muted small">{t('install.free')}</p>}
    </section>
  );
}

/** The full guide: from the menu, the card, or notification settings. */
export function InstallGuide({ way, iosBrowser, onClose }: { way: InstallWay; iosBrowser: 'safari' | 'other'; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal title={t('install.title')} onClose={onClose} size="sm">
      {way === 'installed' ? (
        <p>{t('install.already')}</p>
      ) : way === 'ios' ? (
        <>
          <p>{t('install.cardIos')}</p>
          <IosSteps browser={iosBrowser} />
          <p className="muted small">{t('install.iosAfter')}</p>
        </>
      ) : way === 'prompt' ? (
        <>
          <p>{t('install.card')}</p>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={async () => { onClose(); await promptInstall(); }}>{t('install.button')}</button>
          </div>
        </>
      ) : (
        <>
          <p>{t('install.noneIntro')}</p>
          <ul className="install-steps">
            <li>{t('install.noneAndroid')}</li>
            <li>{t('install.noneDesktop')}</li>
            <li>{t('install.noneMac')}</li>
            <li>{t('install.noneIphone')}</li>
          </ul>
        </>
      )}
    </Modal>
  );
}
