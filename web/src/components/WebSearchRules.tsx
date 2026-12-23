// Web search rules for one channel or for the tutor: on, off or the workspace default; which sites;
// a daily cap. Used in channel settings and tutor settings.
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';

export type WebSearchMode = 'default' | 'off' | 'on';
export interface WebSearchRulesValue {
  mode: WebSearchMode;
  domains: string[];
  dailyLimit: number;
}

interface SearchProvider {
  provider?: string;
  extra?: { enabled?: boolean; allowlist?: string[] };
}

/** The workspace's search service: whether there is one, whether it's on by default, which sites. */
function useWorkspaceSearch() {
  const [search, setSearch] = useState<SearchProvider | null | undefined>(undefined);
  useEffect(() => {
    api<{ search: SearchProvider | null }>('/admin/providers')
      .then((data) => setSearch(data.search))
      .catch(() => setSearch(null));
  }, []);
  return search;
}

export function parseDomains(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, ''))
    .filter(Boolean);
}

export function WebSearchRules({
  value,
  onChange,
  kind,
}: {
  value: WebSearchRulesValue;
  onChange: (next: WebSearchRulesValue) => void;
  kind: 'channel' | 'tutor';
}) {
  const { t } = useI18n();
  const search = useWorkspaceSearch();
  const [sites, setSites] = useState(value.domains.join('\n'));
  const hasProvider = Boolean(search?.provider);
  const workspaceOn = hasProvider && search?.extra?.enabled !== false;
  const workspaceSites = parseDomains((search?.extra?.allowlist ?? []).join(' '));
  const effectiveOn = value.mode === 'on' || (value.mode === 'default' && workspaceOn);
  const outside = workspaceSites.length ? parseDomains(sites).filter((d) => !workspaceSites.some((w) => d === w || d.endsWith(`.${w}`))) : [];

  return (
    <div className="field web-rules">
      <span>{t('web.title')}</span>
      {search === null || (search !== undefined && !hasProvider) ? <p className="muted small">{t('web.noProvider')}</p> : null}
      <select
        value={value.mode}
        onChange={(event) => onChange({ ...value, mode: event.target.value as WebSearchMode })}
        disabled={search !== undefined && !hasProvider}
        aria-label={t('web.title')}
      >
        <option value="default">{workspaceOn ? t('web.defaultOn') : t('web.defaultOff')}</option>
        <option value="off">{t('web.off')}</option>
        <option value="on">{t('web.on')}</option>
      </select>
      <small className="muted">{kind === 'tutor' ? t('web.tutorHelp') : t('web.channelHelp')}</small>
      {effectiveOn && hasProvider ? (
        <div className="web-rules-more">
          <label className="field">
            <span>{t('web.sites')}</span>
            <textarea
              rows={3}
              value={sites}
              onChange={(event) => {
                setSites(event.target.value);
                onChange({ ...value, domains: [...new Set(parseDomains(event.target.value))] });
              }}
              placeholder={'khanacademy.org\nopenstax.org'}
            />
            <small className="muted">
              {workspaceSites.length ? t('web.sitesNarrow', { sites: workspaceSites.join(', ') }) : t('web.sitesHelp')}
            </small>
            {outside.length ? <small className="form-error">{t('web.sitesOutside', { sites: outside.join(', ') })}</small> : null}
          </label>
          <label className="field web-cap">
            <span>{kind === 'tutor' ? t('web.capTutor') : t('web.capChannel')}</span>
            <input
              type="number"
              min={0}
              max={kind === 'tutor' ? 1000 : 10000}
              value={value.dailyLimit}
              onChange={(event) => onChange({ ...value, dailyLimit: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
            />
            <small className="muted">{t('web.capHelp')}</small>
          </label>
        </div>
      ) : null}
    </div>
  );
}
