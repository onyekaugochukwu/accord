import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { Avatar } from './Avatar';
import { TagPicker, useKbTags } from './CreateModals';
import { WebSearchRules, type WebSearchMode } from './WebSearchRules';

interface Settings {
  enabled: boolean;
  name: string;
  avatar: string;
  personality: string;
  kbScopes: string[];
  dailyLimit: number;
  model: string;
  webSearch: WebSearchMode;
  webDomains: string[];
  webDailyLimit: number;
}

const COLOURS = ['#1264a3,#0b4f80', '#7c5cff,#4c1d95', '#0f9d76,#06624a', '#e4572e,#9c2f12', '#d97706,#92400e', '#db2777,#9d174d'];

/** Admin settings for the AI tutor, the workspace's AI member that students can message privately. */
export function TutorTab({ onNotice, onSaved }: { onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void; onSaved?: () => void }) {
  const { t } = useI18n();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const tags = useKbTags(true);

  useEffect(() => {
    void api<{ settings: Settings }>('/admin/tutor')
      .then((result) => setSettings(result.settings))
      .catch((err) => onNotice(errorMessage(err), 'warn'));
  }, [onNotice]);

  if (!settings) return <p className="muted">{t('tutor.loading')}</p>;
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ settings: Settings }>('/admin/tutor', { method: 'PUT', body: settings });
      setSettings(result.settings);
      onNotice(t('tutor.saved'), 'success');
      onSaved?.();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack tutor-settings" onSubmit={(event) => void save(event)}>
      <div>
        <h3>{t('tutor.settingsTitle')}</h3>
        <p className="muted small">{t('tutor.settingsHelp')}</p>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={settings.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
        <span>
          <strong>{t('tutor.enable')}</strong>
          <small>{t('tutor.enableHelp')}</small>
        </span>
      </label>
      <div className="tutor-identity">
        <Avatar name={settings.name || 'AI'} avatar={settings.avatar} size={44} />
        <label className="field">
          <span>{t('tutor.name')}</span>
          <input value={settings.name} maxLength={40} required onChange={(event) => set({ name: event.target.value })} />
        </label>
      </div>
      <div className="field">
        <span>{t('tutor.colour')}</span>
        <div className="tutor-colours">
          {COLOURS.map((colour) => (
            <button
              type="button"
              key={colour}
              className={settings.avatar === colour ? 'on' : ''}
              aria-pressed={settings.avatar === colour}
              aria-label={colour}
              onClick={() => set({ avatar: colour })}
            >
              <Avatar name={settings.name || 'AI'} avatar={colour} size={30} />
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t('tutor.personality')}</span>
        <textarea rows={4} maxLength={1500} value={settings.personality} onChange={(event) => set({ personality: event.target.value })} />
        <small className="muted">{t('tutor.personalityHelp')}</small>
      </label>
      <div className="field">
        <span>{t('tutor.material')}</span>
        <TagPicker knownTags={tags} selected={settings.kbScopes} onChange={(kbScopes) => set({ kbScopes })} />
        <small className="muted">{t('tutor.materialHelp')}</small>
      </div>
      <WebSearchRules
        kind="tutor"
        value={{ mode: settings.webSearch ?? 'off', domains: settings.webDomains ?? [], dailyLimit: settings.webDailyLimit ?? 5 }}
        onChange={(web) => set({ webSearch: web.mode, webDomains: web.domains, webDailyLimit: web.dailyLimit })}
      />
      <div className="tutor-row">
        <label className="field">
          <span>{t('tutor.limit')}</span>
          <input
            type="number"
            min={0}
            max={1000}
            value={settings.dailyLimit}
            onChange={(event) => set({ dailyLimit: Math.max(0, Math.min(1000, Number(event.target.value) || 0)) })}
          />
          <small className="muted">{t('tutor.limitHelp')}</small>
        </label>
        <label className="field">
          <span>{t('tutor.model')}</span>
          <input value={settings.model} maxLength={120} placeholder={t('tutor.modelPlaceholder')} onChange={(event) => set({ model: event.target.value })} />
          <small className="muted">{t('tutor.modelHelp')}</small>
        </label>
      </div>
      <p className="muted small">{t('tutor.privacyAdmin')}</p>
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? t('tutor.saving') : t('tutor.save')}
        </button>
      </div>
    </form>
  );
}
