import { Fragment, useEffect, useRef, useState } from 'react';
import { localeNames, useI18n, type Locale } from '../i18n';
import { getTheme, setTheme, type Theme } from '../theme';
import type {
  AuditEntry,
  ProviderSummary,
  ProvidersMap,
  AnswerGap,
  QualityStats,
  Group,
  AiEval,
  NotificationPreferences,
  SessionInfo,
  SsoSummary,
  User,
  WorkspaceInfo,
  WorkspaceSettings,
  OffsiteStatus,
} from '../types';
import { api, errorMessage } from '../lib/api';
import { presetsFor } from '../lib/providerPresets';
import { Avatar } from './Avatar';
import { fmtRelative, fmtTime } from '../lib/format';
import QRCode from 'qrcode';
import { Icon } from './Icon';
import { Modal } from './Modal';

type ProviderKind = 'chat' | 'chat_fallback' | 'embedding' | 'search';

function ProviderForm({
  kind,
  summary,
  onSaved,
  onNotice,
}: {
  kind: ProviderKind;
  summary: ProviderSummary | null;
  onSaved: (kind: ProviderKind, summary: ProviderSummary) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const presets = presetsFor(kind);
  const fallback = presets[0]!;
  const [provider, setProvider] = useState(summary?.provider ?? fallback.id);
  const [baseUrl, setBaseUrl] = useState(summary?.baseUrl ?? fallback.baseUrl);
  const [model, setModel] = useState(summary?.model ?? fallback.model);
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(summary?.extra?.enabled !== false);
  const [topK, setTopK] = useState(String(summary?.extra?.topK ?? 5));
  const [allowlist, setAllowlist] = useState(
    Array.isArray(summary?.extra?.allowlist) ? (summary.extra.allowlist as string[]).join(', ') : '',
  );
  const [models, setModels] = useState<string[]>([]);
  const [embeddingDim, setEmbeddingDim] = useState<number | undefined>();
  const [searchResults, setSearchResults] = useState<number | undefined>();
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testError, setTestError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!summary) return;
    setProvider(summary.provider);
    setBaseUrl(summary.baseUrl);
    setModel(summary.model);
    setEnabled(summary.extra?.enabled !== false);
    setTopK(String(summary.extra?.topK ?? 5));
    setAllowlist(Array.isArray(summary.extra?.allowlist) ? (summary.extra.allowlist as string[]).join(', ') : '');
  }, [summary]);

  function applyPreset(id: string) {
    setProvider(id);
    const preset = presets.find((item) => item.id === id);
    if (preset) {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
      setModels([]);
      setTestError('');
      setSaved(false);
    }
  }

  function extra() {
    if (kind !== 'search') return {};
    return {
      enabled,
      topK: Number(topK) || 5,
      allowlist: allowlist
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    };
  }

  async function test() {
    setTesting(true);
    setTestError('');
    setModels([]);
    setEmbeddingDim(undefined);
    setSearchResults(undefined);
    try {
      const result = await api<{ models: string[]; embeddingDim?: number; results?: number }>(
        `/admin/providers/${kind}/test`,
        {
          body: {
            provider,
            baseUrl,
            model,
            apiKey: apiKey || undefined,
            extra: extra(),
          },
        },
      );
      setModels(result.models || []);
      setEmbeddingDim(result.embeddingDim);
      setSearchResults(result.results);
      if (!model && result.models?.[0]) setModel(result.models[0]);
      onNotice('Connection test succeeded.', 'success');
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    setSaveError('');
    setSaved(false);
    try {
      const result = await api<{ config: ProviderSummary }>(`/admin/providers/${kind}`, {
        method: 'PUT',
        body: {
          provider,
          baseUrl,
          model,
          apiKey: apiKey || undefined,
          extra: extra(),
        },
      });
      onSaved(kind, result.config);
      setApiKey('');
      setSaved(true);
      onNotice(
        `${kind === 'chat' ? 'Chat' : kind === 'embedding' ? 'Embedding' : 'Web search'} settings saved.`,
        'success',
      );
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function clearKey() {
    if (!window.confirm('Remove the saved API key for this provider?')) return;
    try {
      const result = await api<{ config: ProviderSummary }>(`/admin/providers/${kind}`, {
        method: 'PUT',
        body: { provider, baseUrl, model, apiKey: '', extra: extra() },
      });
      onSaved(kind, result.config);
      onNotice('Saved API key removed.', 'success');
    } catch (err) {
      setSaveError(errorMessage(err));
    }
  }

  const preset = presets.find((item) => item.id === provider);

  return (
    <section className="provider-card">
      <div className="provider-card-head">
        <div>
          <h4>
            {kind === 'chat'
              ? 'Drafting model'
              : kind === 'chat_fallback'
                ? 'Fallback drafting model'
                : kind === 'embedding'
                  ? 'Embedding model'
                  : 'Web search'}
          </h4>
          <p className="muted small">
            {kind === 'chat'
              ? 'Used to synthesize drafts and answers. Independent from the embedding model.'
              : kind === 'chat_fallback'
                ? 'Tried automatically if the primary drafting provider fails. Optional.'
                : kind === 'embedding'
                ? 'Used for vector search and semantic deduplication. Switching models can change vector dimensions; old chunks stay keyword-searchable.'
                : 'Optional. Retrieved pages are added as cited context for drafts.'}
          </p>
        </div>
        {summary?.hasKey ? <span className="key-badge"><Icon name="lock" size={12} /> key saved</span> : null}
      </div>

      <div className="form-grid">
        <label className="field">
          <span>Provider</span>
          <select value={provider} onChange={(event) => applyPreset(event.target.value)}>
            {presets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        {kind !== 'search' ? (
          <label className="field">
            <span>Model ID</span>
            <input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              list={`models-${kind}`}
              placeholder={preset?.model || 'model-id'}
            />
            <datalist id={`models-${kind}`}>
              {models.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
        ) : null}

        <label className="field span-2">
          <span>Base URL</span>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder={preset?.baseUrl || 'https://host/v1'}
          />
        </label>

        <label className="field span-2">
          <span>API key {summary?.hasKey ? '(leave blank to keep the saved key)' : '(optional for local models)'}</span>
          <input
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            type="password"
            placeholder={summary?.hasKey ? '•••••••• saved' : 'sk-…'}
            autoComplete="new-password"
          />
          <small className="muted">
            <Icon name="lock" size={11} /> Encrypted at rest (AES-256-GCM). Never sent to browsers after saving.
            {summary?.hasKey ? (
              <button className="link-btn" onClick={() => void clearKey()} type="button">
                Forget saved key
              </button>
            ) : null}
          </small>
        </label>

        {kind === 'search' ? (
          <>
            <label className="check-row span-2">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              Use web search as extra context for drafts
            </label>
            <label className="field">
              <span>Results per question</span>
              <input
                type="number"
                min={1}
                max={10}
                value={topK}
                onChange={(event) => setTopK(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Domain allowlist (comma-separated)</span>
              <input
                value={allowlist}
                onChange={(event) => setAllowlist(event.target.value)}
                placeholder="docs.example.com, lecture.example.edu"
              />
            </label>
          </>
        ) : null}
      </div>

      {preset?.hint ? <p className="provider-hint">{preset.hint}</p> : null}

      <div className="provider-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void test()} disabled={testing}>
          {testing ? 'Testing…' : 'Test connection & fetch models'}
        </button>
        <button type="button" className="btn btn-primary btn-small" onClick={() => void save()} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        {saved ? <span className="saved-note"><Icon name="check" size={13} /> Saved</span> : null}
      </div>

      {models.length || searchResults !== undefined ? (
        <div className="test-result">
          {models.length ? (
            <>
              <strong>{models.length} models available.</strong>
              <span className="muted"> {models.slice(0, 6).join(', ')}{models.length > 6 ? '…' : ''}</span>
            </>
          ) : (
            <strong>Connection succeeded.</strong>
          )}
          {embeddingDim ? <span className="muted"> · embedding dimension {embeddingDim}</span> : null}
          {searchResults !== undefined ? <span className="muted"> · test returned {searchResults} results</span> : null}
        </div>
      ) : null}
      {testError ? <div className="form-error">{testError}</div> : null}
      {saveError ? <div className="form-error">{saveError}</div> : null}
    </section>
  );
}

function RulesTab({
  settings,
  onSaved,
  onNotice,
}: {
  settings: WorkspaceSettings;
  onSaved: (settings: WorkspaceSettings) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState(settings);
  const [inviteDate, setInviteDate] = useState('');
  const [domains, setDomains] = useState('');
  // Kept apart from the number so that clearing the field never means "unlimited".
  const [unlimitedTriggers, setUnlimitedTriggers] = useState(settings.rateLimitCount === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function toLocalInput(timestamp: number): string {
    const date = new Date(timestamp);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  useEffect(() => {
    setForm(settings);
    setInviteDate(settings.inviteExpiresAt ? toLocalInput(settings.inviteExpiresAt) : '');
    setDomains(settings.allowedEmailDomains.join(', '));
    setUnlimitedTriggers(settings.rateLimitCount === 0);
  }, [settings]);

  function update<K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ settings: WorkspaceSettings }>('/admin/settings', {
        method: 'PATCH',
        body: {
          ...form,
          rateLimitCount: unlimitedTriggers ? 0 : form.rateLimitCount,
          inviteExpiresAt: inviteDate ? new Date(inviteDate).getTime() : null,
          allowedEmailDomains: domains
            .split(',')
            .map((value) => value.trim().toLowerCase().replace(/^@/, ''))
            .filter(Boolean),
        },
      });
      onSaved(result.settings);
      onNotice('AI rules updated.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={save}>
      <div className="form-grid">
        <label className="field">
          <span>Answer attribution</span>
          <select value={form.attribution} onChange={(event) => update('attribution', event.target.value as 'admin' | 'bot')}>
            <option value="admin">Post as the approving admin, tagged “via Accord AI”</option>
            <option value="bot">Post as Accord AI, tagged “Approved by &lt;admin&gt;”</option>
          </select>
        </label>
        <label className="field">
          <span>Max question length (characters)</span>
          <input
            type="number"
            min={100}
            max={10000}
            value={form.maxQuestionChars}
            onChange={(event) => update('maxQuestionChars', Number(event.target.value))}
          />
        </label>
        <div>
          <label className="field">
            <span>AI triggers per user</span>
            <input
              type="number"
              min={1}
              max={100000}
              required
              disabled={unlimitedTriggers}
              value={unlimitedTriggers ? '' : form.rateLimitCount}
              placeholder={unlimitedTriggers ? 'Unlimited' : undefined}
              onChange={(event) => update('rateLimitCount', Number(event.target.value))}
            />
          </label>
          <label className="check-row" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={unlimitedTriggers}
              onChange={(event) => {
                setUnlimitedTriggers(event.target.checked);
                if (!event.target.checked && form.rateLimitCount < 1) update('rateLimitCount', 5);
              }}
            />
            <span>
              <strong>Unlimited</strong>
              <small>No per-user limit. The daily token budget still applies unless it is set to 0.</small>
            </span>
          </label>
        </div>
        <label className="field">
          <span>Rate-limit window (minutes)</span>
          <input
            type="number"
            min={1}
            max={1440}
            disabled={unlimitedTriggers}
            value={form.rateLimitWindowMinutes}
            onChange={(event) => update('rateLimitWindowMinutes', Number(event.target.value))}
          />
        </label>
        <label className="field">
          <span>Daily workspace token budget</span>
          <input
            type="number"
            min={0}
            value={form.dailyTokenBudget}
            onChange={(event) => update('dailyTokenBudget', Number(event.target.value))}
          />
          <small className="muted">0 disables the budget. The assistant auto-pauses when the budget is reached.</small>
        </label>
        <label className="field">
          <span>Claim lock timeout (minutes)</span>
          <input
            type="number"
            min={2}
            max={240}
            value={form.claimTimeoutMinutes}
            onChange={(event) => update('claimTimeoutMinutes', Number(event.target.value))}
          />
          <small className="muted">An admin’s claim expires after this, so another admin can take over.</small>
        </label>
        <label className="field">
          <span>Remind staff about waiting questions after (hours)</span>
          <input
            type="number"
            min={0}
            max={168}
            value={form.reviewReminderHours}
            onChange={(event) => update('reviewReminderHours', Number(event.target.value))}
          />
          <small className="muted">Repeats daily while a question stays open. 0 turns reminders off.</small>
        </label>
        <label className="field">
          <span>Invite code expires</span>
          <input
            type="datetime-local"
            value={inviteDate}
            onChange={(event) => setInviteDate(event.target.value)}
          />
          <small className="muted">Leave empty for no expiry. Self-registration checks this at signup.</small>
        </label>
        <label className="field">
          <span>Allowed email domains</span>
          <input
            value={domains}
            onChange={(event) => setDomains(event.target.value)}
            placeholder="example.edu, company.com (empty = any)"
          />
          <small className="muted">Comma-separated. Only matching domains may use the invite code.</small>
        </label>
      </div>

      <div className="rules-box">
        <h4>Retention &amp; privacy</h4>
        <div className="form-grid">
          <label className="field">
            <span>Message retention (days)</span>
            <input
              type="number"
              min={0}
              max={3650}
              value={form.messageRetentionDays}
              onChange={(event) => update('messageRetentionDays', Number(event.target.value))}
            />
            <small className="muted">0 = keep forever (default). When set, older messages are soft-deleted daily.</small>
          </label>
          <label className="check-row" style={{ alignSelf: 'end', paddingBottom: 6 }}>
            <input
              type="checkbox"
              checked={form.redactPii}
              onChange={(event) => update('redactPii', event.target.checked)}
            />
            <span>
              <strong>Redact PII in AI prompts</strong>
              <small>Masks emails, phone numbers, ID-like and long numeric strings before sending question/context to the AI provider.</small>
            </span>
          </label>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={form.requireEmailVerification}
            onChange={(event) => update('requireEmailVerification', event.target.checked)}
          />
          <span>
            <strong>Require email verification for self-registration</strong>
            <small>Requires SMTP. Admin-created and CSV-imported accounts are treated as verified. If SMTP is not configured, new accounts are auto-verified.</small>
          </span>
        </label>
      </div>

      <div className="rules-box">
        <h4>Automated backups</h4>
        <div className="form-grid">
          <label className="check-row" style={{ alignSelf: 'end', paddingBottom: 6 }}>
            <input
              type="checkbox"
              checked={form.backupEnabled}
              onChange={(event) => update('backupEnabled', event.target.checked)}
            />
            <span>
              <strong>Enable scheduled backups</strong>
              <small>Backups are written to data/backups on the server. They contain password hashes and should be protected.</small>
            </span>
          </label>
          <div />
          <label className="field">
            <span>Backup interval (hours)</span>
            <input
              type="number"
              min={1}
              max={720}
              value={form.backupIntervalHours}
              onChange={(event) => update('backupIntervalHours', Number(event.target.value))}
            />
          </label>
          <label className="field">
            <span>Keep recent backups</span>
            <input
              type="number"
              min={1}
              max={90}
              value={form.backupRetention}
              onChange={(event) => update('backupRetention', Number(event.target.value))}
            />
          </label>
        </div>
      </div>

      <div className="rules-box">
        <label className="check-row">
          <input
            type="checkbox"
            checked={form.dedupeEnabled}
            onChange={(event) => update('dedupeEnabled', event.target.checked)}
          />
          <span>
            <strong>Reuse recently approved answers</strong>
            <small>If a new question is very similar to an approved answer, reuse it without an LLM call. It still requires admin approval.</small>
          </span>
        </label>
        {form.dedupeEnabled ? (
          <div className="form-grid">
            <label className="field">
              <span>Similarity threshold</span>
              <input
                type="number"
                min={0.5}
                max={0.999}
                step={0.001}
                value={form.dedupeThreshold}
                onChange={(event) => update('dedupeThreshold', Number(event.target.value))}
              />
            </label>
            <label className="field">
              <span>Lookback (days)</span>
              <input
                type="number"
                min={1}
                max={365}
                value={form.dedupeDays}
                onChange={(event) => update('dedupeDays', Number(event.target.value))}
              />
            </label>
          </div>
        ) : null}
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          checked={form.draftWithoutTag}
          onChange={(event) => update('draftWithoutTag', event.target.checked)}
        />
        <span>
          <strong>Draft an answer to every question</strong>
          <small>
            When off, the AI only drafts if the question tags an admin. Posts by admins and moderators always need a
            tag. Nothing is published without approval either way, but more drafts use more tokens.
          </small>
        </span>
      </label>

      <label className="check-row">
        <input type="checkbox" checked={form.aiPaused} onChange={(event) => update('aiPaused', event.target.checked)} />
        <span>
          <strong>Pause the AI assistant</strong>
          <small>Questions still post normally; no drafts are generated. Rate-limit notices explain this to members.</small>
        </span>
      </label>

      <label className="field">
        <span>Extra system-prompt guidance (optional)</span>
        <textarea
          rows={3}
          value={form.systemPromptExtra}
          onChange={(event) => update('systemPromptExtra', event.target.value)}
          placeholder="e.g. Always mention the academic integrity policy when discussing assignments."
          maxLength={2000}
        />
      </label>
      <label className="field">
        <span>Custom prompt template (optional) · current prompt v{form.promptVersion}</span>
        <textarea
          rows={4}
          value={form.promptTemplate}
          onChange={(event) => update('promptTemplate', event.target.value)}
          placeholder={'Use {{workspace}}, {{channel}}, {{date}}, {{extra}}. Leave empty for the built-in prompt.'}
          maxLength={8000}
        />
        <small className="muted">
          Appended to Accord’s built-in citation/no-fabrication rules. Changing this or the guidance above bumps the
          prompt version; drafts record the version they were generated with.
        </small>
      </label>

      {error ? <div className="form-error">{error}</div> : null}
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save AI rules'}
        </button>
      </div>
    </form>
  );
}

interface RowAction {
  label: string;
  danger?: boolean;
  run: () => void;
}

function RowMenu({ label, actions }: { label: string; actions: (RowAction | false | undefined)[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div
      className="msg-menu-wrap"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        // Closes this menu only, not the settings window around it.
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button className="icon-btn" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" size={17} />
      </button>
      {open ? (
        <div className="msg-menu">
          {actions.map((action) =>
            action ? (
              <button
                key={action.label}
                className={action.danger ? 'danger' : ''}
                onClick={() => {
                  setOpen(false);
                  action.run();
                }}
              >
                {action.label}
              </button>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  );
}

function MembersTab({
  me,
  onMembersChanged,
  onNotice,
}: {
  me: User;
  onMembersChanged: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'moderator' | 'member'>('member');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [csv, setCsv] = useState('');
  const [importResult, setImportResult] = useState<{
    created: { name: string; email: string; role: string; password: string; groups: string[] }[];
    errors: { line: number; error: string }[];
    warnings: { line: number; error: string }[];
    emailing: boolean;
  } | null>(null);
  const [canEmail, setCanEmail] = useState(false);
  const [sendWelcome, setSendWelcome] = useState(true);
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<User | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [deleteMessages, setDeleteMessages] = useState(false);
  const [importing, setImporting] = useState(false);

  async function load() {
    try {
      const result = await api<{ users: User[]; canEmail: boolean }>('/admin/users');
      setUsers(result.users);
      setCanEmail(result.canEmail);
    } catch (err) {
      setError(errorMessage(err));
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
      await api('/admin/users', { body: { name, email, password, role, sendWelcome: canEmail && sendWelcome } });
      setName('');
      setEmail('');
      setPassword('');
      setRole('member');
      await load();
      onMembersChanged();
      onNotice('Member created.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function updateUser(user: User, patch: Record<string, unknown>) {
    try {
      await api(`/admin/users/${user.id}`, { method: 'PATCH', body: patch });
      await load();
      onMembersChanged();
      onNotice('Member updated.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function importCsv() {
    setImporting(true);
    setError('');
    try {
      const result = await api<{
        created: { name: string; email: string; role: string; password: string; groups: string[] }[];
        errors: { line: number; error: string }[];
        warnings: { line: number; error: string }[];
        emailing: boolean;
      }>('/admin/users/import', { body: { csv, defaultRole: 'member', sendWelcome: canEmail && sendWelcome } });
      setImportResult(result);
      await load();
      onMembersChanged();
      onNotice(`${result.created.length} users imported.`, 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setImporting(false);
    }
  }

  function downloadImport() {
    if (!importResult) return;
    const rows = [
      'name,email,role,temporary_password,groups',
      ...importResult.created.map((user) =>
        [user.name, user.email, user.role, user.password, user.groups.join(';')]
          .map((value) => `"${String(value).replaceAll('"', '""')}"`)
          .join(','),
      ),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([rows], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'accord-imported-users.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function emailLink(user: User) {
    try {
      await api(`/admin/users/${user.id}/welcome`, { method: 'POST' });
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function deleteUser(event: React.FormEvent) {
    event.preventDefault();
    if (!deleting) return;
    setBusy(true);
    setError('');
    try {
      await api(`/admin/users/${deleting.id}`, { method: 'DELETE', body: { confirmName, deleteMessages } });
      onNotice(`${deleting.name}’s account was deleted.`, 'success');
      setDeleting(null);
      await load();
      onMembersChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const welcomeOption = canEmail ? (
    <label className="check-row">
      <input type="checkbox" checked={sendWelcome} onChange={(event) => setSendWelcome(event.target.checked)} />
      <span>
        <strong>Email a sign-in link</strong>
        <small>Each person gets a link to choose their own password. It works for 7 days.</small>
      </span>
    </label>
  ) : (
    <p className="muted small">Set up email under Settings → Email to send people their sign-in link automatically.</p>
  );

  async function changeUsername(user: User) {
    const next = window.prompt(`Username for ${user.name}:`, user.username);
    if (next?.trim() && next.trim() !== user.username) await updateUser(user, { username: next });
  }

  async function resetPassword(user: User) {
    const next = window.prompt(`New password for ${user.name} (min 8 characters):`);
    if (!next) return;
    if (next.length < 8) {
      onNotice('Password must be at least 8 characters.', 'warn');
      return;
    }
    await updateUser(user, { newPassword: next });
  }

  const deleteForm = deleting ? (
    <form className="rules-box danger-zone" onSubmit={deleteUser}>
      <h4>Delete {deleting.name}’s account</h4>
      <p className="muted small">
        This cannot be undone. It removes their name, email, and sign-in. Their messages stay, shown as “Deleted
        member”, unless you tick the box. Approved AI answers stay in the library, and existing backups still
        contain the account until they expire.
      </p>
      <label className="check-row">
        <input type="checkbox" checked={deleteMessages} onChange={(event) => setDeleteMessages(event.target.checked)} />
        <span>
          <strong>Also delete every message and file they posted</strong>
          <small>Includes their direct messages.</small>
        </span>
      </label>
      <label className="field">
        <span>Type “{deleting.name}” to confirm</span>
        <input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoFocus />
      </label>
      {error ? <div className="form-error">{error}</div> : null}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={() => setDeleting(null)}>
          Cancel
        </button>
        <button className="btn btn-danger-ghost" disabled={busy || confirmName.trim() !== deleting.name.trim()}>
          Delete account
        </button>
      </div>
    </form>
  ) : null;

  const term = search.trim().toLowerCase();
  const shown = users.filter((user) => `${user.name} @${user.username} ${user.email}`.toLowerCase().includes(term));

  return (
    <div className="stack">
      <div className="member-search">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name, username, or email"
          aria-label="Search members"
        />
        <span className="muted small">{term ? `${shown.length} of ${users.length}` : `${users.length} members`}</span>
      </div>
      <div className="member-admin-list">
        {!shown.length && term ? <p className="muted small member-none">No one matches “{search.trim()}”.</p> : null}
        {shown.map((user) => (
          <Fragment key={user.id}>
          <div className="member-admin-row">
            <Avatar name={user.name} avatar={user.avatar} size={32} />
            <div className="member-admin-meta">
              <div>
                {user.name} <span className="handle">@{user.username}</span>{user.id === me.id ? ' (you)' : ''}
                {user.emailVerified === false ? <span className="email-unverified">unverified</span> : null}
                {user.disabled ? <span className="email-unverified">disabled</span> : null}
              </div>
              <div className="muted small">{user.email}</div>
            </div>
            <select
              value={user.role === 'admin' ? 'admin' : user.canReview ? 'moderator' : 'member'}
              disabled={user.id === me.id}
              onChange={(event) => void updateUser(user, { role: event.target.value })}
            >
              <option value="admin">Admin</option>
              <option value="moderator">Moderator</option>
              <option value="member">Member</option>
            </select>
            <RowMenu
              label={`Actions for ${user.name}`}
              actions={[
                { label: 'Change username', run: () => void changeUsername(user) },
                { label: 'Reset password', run: () => void resetPassword(user) },
                user.emailVerified === false && {
                  label: 'Mark email as verified',
                  run: () => void updateUser(user, { emailVerified: true }),
                },
                user.mfaEnabled && { label: 'Reset 2FA', run: () => void updateUser(user, { resetMfa: true }) },
                canEmail &&
                  user.id !== me.id &&
                  !user.disabled && { label: 'Email sign-in link', run: () => void emailLink(user) },
                user.id !== me.id && {
                  label: user.disabled ? 'Enable account' : 'Disable account',
                  run: () => void updateUser(user, { disabled: !user.disabled }),
                },
                user.id !== me.id && {
                  label: 'Delete account…',
                  danger: true,
                  run: () => {
                    setDeleting(user);
                    setConfirmName('');
                    setDeleteMessages(false);
                    setError('');
                  },
                },
              ]}
            />
          </div>
          {deleting?.id === user.id ? deleteForm : null}
          </Fragment>
        ))}
      </div>

      <form className="member-create" onSubmit={create}>
        <h4>Add a member</h4>
        <p className="muted small">They choose their own password the first time they sign in. To let people sign up by themselves, share the join link under Workspace instead.</p>
        <div className="form-grid">
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label className="field">
            <span>Temporary password</span>
            <input type="text" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required />
          </label>
          <label className="field">
            <span>Role</span>
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as 'admin' | 'moderator' | 'member')}
            >
              <option value="member">Member</option>
              <option value="moderator">Moderator — can review AI drafts and view the KB</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        </div>
        {welcomeOption}
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create member'}
          </button>
        </div>
      </form>

      <div className="rules-box">
        <h4>Import users from CSV</h4>
        <p className="muted small">
          Columns: name,email,role,groups. Roles: admin, moderator, member. Groups are semicolon-separated.
          Each account gets a generated temporary password, which its owner replaces at the first sign-in.
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file) setCsv(await file.text());
            event.target.value = '';
          }}
        />
        <label className="field">
          <span>CSV data</span>
          <textarea
            rows={5}
            value={csv}
            onChange={(event) => setCsv(event.target.value)}
            placeholder={'name,email,role,groups\nAda Lovelace,ada@example.edu,member,Cohort A\nGrace Hopper,grace@example.edu,moderator,Cohort A'}
          />
        </label>
        {welcomeOption}
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          {importResult ? (
            <button type="button" className="btn btn-ghost" onClick={downloadImport}>
              Download credentials CSV
            </button>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={() => void importCsv()} disabled={importing || !csv.trim()}>
            {importing ? 'Importing…' : 'Import users'}
          </button>
        </div>
        {importResult ? (
          <div className="import-results">
            <strong>{importResult.created.length} created, {importResult.errors.length} skipped.</strong>
            {importResult.created.length ? (
              <ul>
                {importResult.created.map((user) => (
                  <li key={user.email}>
                    {user.name} · {user.email} · {user.role} · password <code>{user.password}</code>
                  </li>
                ))}
              </ul>
            ) : null}
            {importResult.errors.length ? (
              <ul className="import-errors">
                {importResult.errors.map((entry) => (
                  <li key={`${entry.line}-${entry.error}`}>Line {entry.line}: {entry.error}</li>
                ))}
              </ul>
            ) : null}
            {importResult.warnings.length ? (
              <ul className="import-errors">
                {importResult.warnings.map((entry) => (
                  <li key={`${entry.line}-${entry.error}`}>Line {entry.line}: {entry.error}</li>
                ))}
              </ul>
            ) : null}
            {importResult.emailing ? <p className="small">Sign-in links are being emailed. You will be told when they are done.</p> : null}
            <p className="muted small">Download the credentials now; temporary passwords are not stored in plaintext.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function WorkspaceTab({
  workspace,
  settings,
  onSettingsSaved,
  onNotice,
}: {
  workspace: WorkspaceInfo;
  settings: WorkspaceSettings;
  onSettingsSaved: (settings: WorkspaceSettings) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(workspace.name);
  const [workspaceLocale, setWorkspaceLocale] = useState<Locale>((settings.locale as Locale) || 'en');
  const [workspaceTheme, setWorkspaceTheme] = useState<'light' | 'dark' | 'system'>(settings.theme || 'system');
  const [broadcastPermission, setBroadcastPermission] = useState<'admins' | 'moderators' | 'members'>(
    settings.broadcastMentionPermission || 'admins',
  );
  const [inviteCode, setInviteCode] = useState(workspace.inviteCode ?? '');
  const [usage, setUsage] = useState<{ tokensToday: number; tokenBudget: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [disableError, setDisableError] = useState('');
  const [exportError, setExportError] = useState('');
  const [backups, setBackups] = useState<{ name: string; size: number; createdAt: number }[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [offsite, setOffsite] = useState<OffsiteStatus | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  async function loadBackups() {
    try {
      const result = await api<{
        backups: { name: string; size: number; createdAt: number }[];
        offsite: OffsiteStatus;
      }>('/admin/backups');
      setBackups(result.backups);
      setOffsite(result.offsite);
    } catch {
      // handled by the general error surface
    }
  }

  useEffect(() => {
    void loadBackups();
  }, []);

  useEffect(() => {
    if (!offsite?.running) return;
    const timer = setInterval(() => void loadBackups(), 3000);
    return () => clearInterval(timer);
  }, [offsite?.running]);

  async function runOffsite() {
    try {
      const result = await api<{ offsite: OffsiteStatus }>('/admin/backups/offsite', { method: 'POST' });
      setOffsite(result.offsite);
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  useEffect(() => {
    api<{ usage: { tokensToday: number; tokenBudget: number }; workspace: { inviteCode: string } }>('/admin/workspace')
      .then((result) => {
        setUsage(result.usage);
        setInviteCode(result.workspace.inviteCode);
      })
      .catch(() => undefined);
  }, []);

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/admin/workspace', { method: 'PATCH', body: { name } });
      onNotice('Workspace renamed. Reload to see it everywhere.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(false);
    }
  }

  async function saveLocale(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ settings: WorkspaceSettings }>('/admin/settings', {
        method: 'PATCH',
        body: { locale: workspaceLocale, theme: workspaceTheme },
      });
      onSettingsSaved(result.settings);
      setTheme(workspaceTheme);
      onNotice(t('settings.workspaceLanguageSaved'), 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(false);
    }
  }

  async function saveBroadcast(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ settings: WorkspaceSettings }>('/admin/settings', {
        method: 'PATCH',
        body: { broadcastMentionPermission: broadcastPermission },
      });
      onSettingsSaved(result.settings);
      onNotice(t('settings.broadcastSaved'), 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(false);
    }
  }

  const joinLink = `${window.location.origin}/join#code=${encodeURIComponent(inviteCode)}`;

  async function copyJoinLink() {
    try {
      await navigator.clipboard.writeText(joinLink);
      onNotice('Join link copied.', 'success');
    } catch {
      onNotice('Could not copy. Select the link and copy it yourself.', 'warn');
    }
  }

  async function rotate() {
    if (!window.confirm('Create a new join link? The current link and code stop working.')) return;
    try {
      const result = await api<{ inviteCode: string }>('/admin/invite/rotate', { method: 'POST' });
      setInviteCode(result.inviteCode);
      onNotice('New join link created.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function createBackupNow() {
    setBackupBusy(true);
    try {
      await api('/admin/backups', { method: 'POST' });
      await loadBackups();
      onNotice('Backup created.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBackupBusy(false);
    }
  }

  async function deleteBackup(name: string) {
    if (!window.confirm(`Delete backup ${name}?`)) return;
    try {
      await api(`/admin/backups/${encodeURIComponent(name)}`, { method: 'DELETE' });
      await loadBackups();
      onNotice('Backup deleted.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function deleteWorkspace() {
    const confirmation = window.prompt(
      `This permanently deletes “${workspace.name}”, including messages, accounts, KB, groups, and settings. Existing backup files are not removed automatically. Type the workspace name to confirm:`,
    );
    if (confirmation === null) return;
    if (confirmation.trim() !== workspace.name) {
      setDeleteError('Workspace name did not match.');
      return;
    }
    if (!window.confirm('Final confirmation: permanently delete this workspace?')) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api('/admin/workspace/delete', { body: { confirmName: confirmation.trim() } });
      window.location.assign('/');
    } catch (err) {
      setDeleteError(errorMessage(err));
      setDeleteBusy(false);
    }
  }

  async function exportWorkspace() {
    setExportError('');
    try {
      const response = await fetch('/api/admin/export', { credentials: 'include' });
      if (!response.ok) throw new Error('Export failed');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `accord-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      onNotice('Workspace export downloaded.', 'success');
    } catch (err) {
      setExportError(errorMessage(err));
    }
  }

  async function disableWorkspace() {
    if (
      !window.confirm(
        'Disable this workspace? Everyone will lose access immediately and data will be retained. An admin can re-enable it by signing in.',
      )
    ) {
      return;
    }
    setDisabling(true);
    setDisableError('');
    try {
      await api('/admin/workspace/disable', { method: 'POST' });
      window.location.assign('/');
    } catch (err) {
      setDisableError(errorMessage(err));
      setDisabling(false);
    }
  }

  return (
    <div className="stack">
      <p className="muted small">{t('settings.workspaceNote')}</p>
      <form className="form-grid" onSubmit={saveName}>
        <label className="field span-2">
          <span>Workspace name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} />
        </label>
        <div className="form-actions span-2">
          <button className="btn btn-primary" disabled={busy || name === workspace.name}>
            Save name
          </button>
        </div>
      </form>

      <form className="form-grid" onSubmit={saveLocale}>
        <label className="field span-2">
          <span>{t('settings.workspaceLanguage')}</span>
          <select
            value={workspaceLocale}
            onChange={(event) => setWorkspaceLocale(event.target.value as Locale)}
          >
            {(Object.keys(localeNames) as Locale[]).map((code) => (
              <option key={code} value={code}>{localeNames[code]}</option>
            ))}
          </select>
          <small className="muted">{t('settings.workspaceLanguageHelp')}</small>
        </label>
        <label className="field span-2">
          <span>{t('settings.workspaceTheme')}</span>
          <select
            value={workspaceTheme}
            onChange={(event) => setWorkspaceTheme(event.target.value as 'light' | 'dark' | 'system')}
          >
            <option value="light">{t('theme.light')}</option>
            <option value="dark">{t('theme.dark')}</option>
            <option value="system">{t('theme.system')}</option>
          </select>
          <small className="muted">{t('settings.workspaceThemeHelp')}</small>
        </label>
        <div className="form-actions span-2">
          <button
            className="btn btn-primary"
            disabled={
              busy ||
              (workspaceLocale === (settings.locale || 'en') &&
                workspaceTheme === (settings.theme || 'system'))
            }
          >
            {t('settings.saveAppearance')}
          </button>
        </div>
      </form>

      <div className="rules-box">
        <h4>{t('settings.broadcastMentionPermission')}</h4>
        <p className="muted small">{t('settings.broadcastPermissionHelp')}</p>
        <form className="channel-option" onSubmit={saveBroadcast}>
          <select
            value={broadcastPermission}
            onChange={(event) =>
              setBroadcastPermission(event.target.value as 'admins' | 'moderators' | 'members')
            }
          >
            <option value="admins">{t('settings.broadcastAdmins')}</option>
            <option value="moderators">{t('settings.broadcastModerators')}</option>
            <option value="members">{t('settings.broadcastMembers')}</option>
          </select>
          <button
            className="btn btn-primary btn-small"
            disabled={busy || broadcastPermission === (settings.broadcastMentionPermission || 'admins')}
          >
            {t('settings.saveBroadcast')}
          </button>
        </form>
      </div>

      <div className="rules-box">
        <h4>Join link</h4>
        <p className="muted small">
          Anyone with this link can create a member account. Limit it by date or email domain under Guardrails. The code
          also works on its own: <code>{inviteCode}</code>
        </p>
        <div className="invite-row">
          <input className="invite-link" readOnly value={joinLink} aria-label="Join link" onFocus={(event) => event.target.select()} />
          <button className="btn btn-primary btn-small" onClick={() => void copyJoinLink()}>
            Copy link
          </button>
          <button className="btn btn-ghost btn-small" onClick={() => void rotate()}>
            New link
          </button>
        </div>
      </div>

      <div className="rules-box">
        <h4>Today’s AI usage</h4>
        {usage ? (
          <>
            <div className="usage-bar">
              <div
                className="usage-fill"
                style={{
                  width: `${usage.tokenBudget > 0 ? Math.min(100, (usage.tokensToday / usage.tokenBudget) * 100) : 0}%`,
                }}
              />
            </div>
            <p className="muted small">
              {usage.tokensToday.toLocaleString()} tokens used
              {usage.tokenBudget > 0 ? ` of ${usage.tokenBudget.toLocaleString()} daily budget` : ' (no daily budget)'}.
            </p>
          </>
        ) : (
          <p className="muted small">Loading usage…</p>
        )}
      </div>

      <div className="rules-box">
        <h4>Export data</h4>
        <p className="muted small">
          Download a JSON export of channels, messages, approved answers, knowledge-base text, users, settings, and
          audit entries. Provider keys, SMTP credentials, and password hashes are excluded.
        </p>
        <div>
          <button className="btn btn-ghost btn-small" onClick={() => void exportWorkspace()}>
            Download workspace export
          </button>
        </div>
        {exportError ? <div className="form-error">{exportError}</div> : null}
      </div>

      <div className="rules-box">
        <h4>Backups</h4>
        <p className="muted small">
          Scheduled backups are configured under Guardrails. Backups include password hashes and provider/SMTP
          ciphertext, so protect the data directory. Restore by stopping Accord and running the restore script.
        </p>
        <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-ghost btn-small" onClick={() => void createBackupNow()} disabled={backupBusy}>
            {backupBusy ? 'Backing up…' : 'Create backup now'}
          </button>
        </div>
        <div className="backup-list">
          {backups.slice(0, 10).map((backup) => (
            <div className="backup-row" key={backup.name}>
              <div>
                <strong>{backup.name}</strong>
                <div className="muted small">
                  {(backup.size / 1024 / 1024).toFixed(1)} MB · {fmtRelative(backup.createdAt)}
                </div>
              </div>
              <div className="group-actions">
                <a
                  className="btn btn-ghost btn-small"
                  href={`/api/admin/backups/${encodeURIComponent(backup.name)}/download`}
                >
                  Download
                </a>
                <button className="btn btn-ghost btn-small" onClick={() => void deleteBackup(backup.name)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
          {!backups.length ? <p className="muted small">No backups yet.</p> : null}
        </div>
      </div>

      <div className="rules-box">
        <h4>Off-site backup</h4>
        {offsite && !offsite.configured ? (
          <p className="muted small">
            Not set up. The backups above stay on this server and leave out attachments and PDFs, so losing the server
            would lose everything. The README explains how to connect Google Drive or OneDrive.
          </p>
        ) : null}
        {offsite?.configured ? (
          <>
            <p className="muted small">
              Every night, the database and all stored files are encrypted and copied to your cloud storage. Deleted and
              changed items are kept there for {offsite.historyDays} days.
            </p>
            <p className="small">
              {offsite.running
                ? 'Backing up now…'
                : offsite.lastSuccessAt
                  ? `Last finished ${fmtRelative(offsite.lastSuccessAt)}.`
                  : 'No off-site backup has finished yet.'}
            </p>
            {offsite.problem || offsite.lastError || offsite.warning || offsite.overdue ? (
              <div className="form-error">
                {offsite.problem ||
                  (offsite.lastError ? `The last attempt failed: ${offsite.lastError}` : null) ||
                  offsite.warning ||
                  'No off-site backup has finished in the last two days.'}
              </div>
            ) : null}
            <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
              <button
                className="btn btn-ghost btn-small"
                onClick={() => void runOffsite()}
                disabled={offsite.running || Boolean(offsite.problem)}
              >
                {offsite.running ? 'Backing up…' : 'Back up off-site now'}
              </button>
            </div>
          </>
        ) : null}
      </div>

      <div className="rules-box">
        <h4>Retention</h4>
        <p className="muted small">
          Perpetual by default: Accord has no automatic 90-day history limit. Messages, knowledge-base content, and
          workspace settings remain until an admin deletes them or disables the workspace. Disabling retains everything.
        </p>
      </div>

      <div className="rules-box">
        <h4>Privacy &amp; storage</h4>
        <p className="muted small">
          The server stores messages, chat attachments, knowledge-base PDFs, extracted text, and embeddings. Only people
          who can read a channel can open its files, and deleting a message deletes its files. Audio and video added to
          the knowledge base are transcribed in your browser and never uploaded. Database backups do not include files.
        </p>
      </div>

      <label className="check-row">
        <input type="checkbox" checked readOnly />
        <span>
          <strong>No auto-accept</strong>
          <small>AI drafts can only be published after an admin claims and approves them.</small>
        </span>
      </label>

      <div className="rules-box danger-zone">
        <h4>Disable workspace</h4>
        <p className="muted small">
          Immediately blocks members and admins, disconnects live sessions, and shows a disabled screen. All messages,
          knowledge-base data, accounts, and settings are retained. Any admin can sign in and re-enable it later.
        </p>
        <div>
          <button
            className="btn btn-danger-ghost btn-small"
            onClick={() => void disableWorkspace()}
            disabled={disabling}
          >
            {disabling ? 'Disabling…' : 'Disable workspace'}
          </button>
        </div>
        {disableError ? <div className="form-error">{disableError}</div> : null}
        <div className="delete-workspace">
          <h4>Delete workspace</h4>
          <p className="muted small">
            Permanently removes messages, accounts, groups, knowledge-base text/embeddings, drafts, provider settings,
            and sessions. This cannot be undone. Existing backup files are not deleted automatically; remove those
            separately if you need a full erase.
          </p>
          <button className="btn btn-danger-ghost btn-small" onClick={() => void deleteWorkspace()} disabled={deleteBusy}>
            {deleteBusy ? 'Deleting…' : 'Delete workspace permanently'}
          </button>
          {deleteError ? <div className="form-error">{deleteError}</div> : null}
        </div>
      </div>
    </div>
  );
}

const AVATARS = [
  '#e8912d,#c2410c',
  '#7c5cff,#4c1d95',
  '#36c5f0,#1d6fa3',
  '#2eb67d,#0f7a52',
  '#e01e5a,#9d1238',
  '#f2ab27,#b45309',
  '#8b5cf6,#6d28d9',
  '#14b8a6,#0f766e',
];

function MfaSection({
  me,
  onMeUpdated,
  onNotice,
}: {
  me: User;
  onMeUpdated: (user: User) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const [enabled, setEnabled] = useState(Boolean(me.mfaEnabled));
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function startSetup() {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ secret: string; otpauthUrl: string }>('/me/mfa/setup', { method: 'POST' });
      const qr = await QRCode.toDataURL(result.otpauthUrl, { margin: 1, width: 180 });
      setSetup({ ...result, qr });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ recoveryCodes: string[] }>('/me/mfa/enable', { body: { code } });
      setRecoveryCodes(result.recoveryCodes);
      setEnabled(true);
      setSetup(null);
      setCode('');
      onMeUpdated({ ...me, mfaEnabled: true });
      onNotice('Two-factor authentication enabled. Save your recovery codes now.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setError('');
    try {
      await api('/me/mfa/disable', { body: { password, code } });
      setEnabled(false);
      setRecoveryCodes([]);
      setPassword('');
      setCode('');
      onMeUpdated({ ...me, mfaEnabled: false });
      onNotice('Two-factor authentication disabled.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rules-box security-box">
      <h4>Two-factor authentication</h4>
      <p className="muted small">
        Use a TOTP authenticator app. When enabled, signing in requires your password and a 6-digit code
        or a recovery code.
      </p>
      {enabled ? (
        <>
          <span className="security-status on">Enabled</span>
          {recoveryCodes.length ? (
            <div className="recovery-codes">
              <strong>Save these recovery codes now. They are shown only once.</strong>
              <div className="recovery-grid">
                {recoveryCodes.map((value) => <code key={value}>{value}</code>)}
              </div>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="field">
              <span>Current password</span>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <label className="field">
              <span>Current 6-digit code or recovery code</span>
              <input value={code} onChange={(event) => setCode(event.target.value)} />
            </label>
          </div>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void disable()} disabled={busy || !password || !code}>
            {busy ? 'Disabling…' : 'Disable 2FA'}
          </button>
        </>
      ) : setup ? (
        <>
          <div className="mfa-setup">
            <img src={setup.qr} alt="Authenticator QR code" />
            <div>
              <p className="muted small">Scan the QR code or enter this secret in your authenticator app:</p>
              <code className="mfa-secret">{setup.secret}</code>
            </div>
          </div>
          <label className="field">
            <span>Enter the 6-digit code to confirm</span>
            <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => { setSetup(null); setCode(''); }}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-small" onClick={() => void activate()} disabled={busy || !code}>
              {busy ? 'Verifying…' : 'Enable 2FA'}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn btn-primary btn-small" onClick={() => void startSetup()} disabled={busy}>
          {busy ? 'Starting…' : 'Set up 2FA'}
        </button>
      )}
      {error ? <div className="form-error">{error}</div> : null}
    </div>
  );
}

function SessionsSection({ onNotice }: { onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void }) {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    try {
      const result = await api<{ sessions: SessionInfo[] }>('/me/sessions');
      setSessions(result.sessions);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function revoke(session: SessionInfo) {
    try {
      await api(`/me/sessions/${session.id}`, { method: 'DELETE' });
      if (session.current) window.location.assign('/');
      else await load();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function revokeOthers() {
    try {
      await api('/me/sessions/revoke-others', { method: 'POST' });
      await load();
      onNotice('Other sessions revoked.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  return (
    <div className="rules-box">
      <h4>Sign-in sessions</h4>
      <p className="muted small">Revoke any session you do not recognize. Revoking the current session signs you out.</p>
      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="muted small">Loading sessions…</div>
      ) : (
        <div className="session-list">
          {sessions.map((session) => (
            <div className="session-row" key={session.id}>
              <div className="session-main">
                <div>{session.current ? 'This device' : session.userAgent || 'Unknown device'}</div>
                <div className="muted small">
                  {session.ip || 'unknown IP'} · started {fmtTime(session.createdAt)}
                  {session.lastSeen ? ` · last active ${fmtRelative(session.lastSeen)}` : ''}
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => void revoke(session)}>
                {session.current ? 'Sign out' : 'Revoke'}
              </button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="btn btn-ghost btn-small" onClick={() => void revokeOthers()}>
        Revoke all other sessions
      </button>
    </div>
  );
}

function NotificationsSection({
  me,
  onNotice,
}: {
  me: User;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [pushState, setPushState] = useState<'unknown' | 'off' | 'on' | 'denied' | 'unsupported'>('unknown');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const canReview = me.role === 'admin' || Boolean(me.canReview);

  useEffect(() => {
    api<{ preferences: NotificationPreferences }>('/me/notification-preferences')
      .then((result) => setPrefs(result.preferences))
      .catch((err) => setError(errorMessage(err)));

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushState('unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setPushState('denied');
      return;
    }
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => setPushState(subscription ? 'on' : 'off'))
      .catch(() => setPushState('unsupported'));
  }, []);

  function update<K extends keyof NotificationPreferences>(key: K, value: boolean) {
    setPrefs((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save() {
    if (!prefs) return;
    setBusy(true);
    setError('');
    try {
      await api('/me/notification-preferences', { method: 'PUT', body: prefs });
      onNotice('Notification preferences saved.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function keyToBytes(key: string): Uint8Array {
    const padded = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
    return bytes;
  }

  async function enablePush() {
    setError('');
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        setPushState('unsupported');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushState(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const { publicKey } = await api<{ publicKey: string }>('/push/public-key');
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyToBytes(publicKey) as BufferSource,
        });
      }
      const json = subscription.toJSON();
      await api('/push/subscribe', {
        body: {
          endpoint: subscription.endpoint,
          keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
        },
      });
      setPushState('on');
      onNotice('Browser notifications enabled.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function disablePush() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await api('/push/subscribe', {
          method: 'DELETE',
          body: { endpoint: subscription.endpoint },
        });
        await subscription.unsubscribe();
      }
      setPushState('off');
      onNotice('Browser notifications disabled.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function sendDigestNow() {
    try {
      await api('/me/digest', { method: 'POST' });
      onNotice('Digest sent to your email.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  if (!prefs) {
    return <div className="rules-box"><p className="muted small">Loading notification preferences…</p></div>;
  }

  const rows: { key: keyof NotificationPreferences; label: string; emailKey: keyof NotificationPreferences; pushKey: keyof NotificationPreferences }[] = [
    { label: 'Mentions', emailKey: 'emailMentions', pushKey: 'pushMentions', key: 'emailMentions' },
    { label: 'Thread replies', emailKey: 'emailReplies', pushKey: 'pushReplies', key: 'emailReplies' },
    { label: 'Review requests & AI drafts', emailKey: 'emailDrafts', pushKey: 'pushDrafts', key: 'emailDrafts' },
    { label: 'Answers to your questions', emailKey: 'emailAnswers', pushKey: 'pushAnswers', key: 'emailAnswers' },
    { label: 'Announcements', emailKey: 'emailAnnouncements', pushKey: 'pushAnnouncements', key: 'emailAnnouncements' },
  ];

  return (
    <div className="rules-box">
      <h4>Notifications</h4>
      <p className="muted small">
        In-app notifications are always on. Email requires workspace SMTP. Browser push requires HTTPS, a PWA service
        worker, and permission from this browser.
      </p>
      <div className="notif-grid">
        <span />
        <strong>Email</strong>
        <strong>Push</strong>
        {rows.map((row) => (
          <Fragment key={row.label}>
            <span>{row.label}</span>
            <input
              type="checkbox"
              checked={Boolean(prefs[row.emailKey])}
              onChange={(event) => update(row.emailKey, event.target.checked)}
            />
            <input
              type="checkbox"
              checked={Boolean(prefs[row.pushKey])}
              onChange={(event) => update(row.pushKey, event.target.checked)}
            />
          </Fragment>
        ))}
        <span>Daily review digest</span>
        <input
          type="checkbox"
          checked={prefs.emailDigest}
          onChange={(event) => update('emailDigest', event.target.checked)}
          disabled={!canReview}
        />
        <span className="muted small">{canReview ? '' : 'reviewers only'}</span>
      </div>
      <div className="form-actions notif-actions">
        {canReview ? (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void sendDigestNow()}>
            Send digest now
          </button>
        ) : null}
        {pushState === 'on' ? (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void disablePush()}>
            Disable browser notifications
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => void enablePush()}
            disabled={pushState === 'unsupported' || pushState === 'denied'}
          >
            {pushState === 'denied'
              ? 'Browser permission denied'
              : pushState === 'unsupported'
                ? 'Push not supported'
                : 'Enable browser notifications'}
          </button>
        )}
        <button className="btn btn-primary btn-small" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save notification preferences'}
        </button>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
    </div>
  );
}

function AppearanceTab({
  me,
  onMeUpdated,
  onNotice,
}: {
  me: User;
  onMeUpdated: (user: User) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { locale, setLocale, t } = useI18n();
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const [preferredLocale, setPreferredLocale] = useState<Locale>((me.locale as Locale) || locale);
  const [busy, setBusy] = useState(false);

  async function saveLanguage(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ user: User }>('/me', {
        method: 'PATCH',
        body: { locale: preferredLocale },
      });
      onMeUpdated({ ...me, ...result.user });
      setLocale(preferredLocale);
      onNotice(t('settings.languageSaved'), 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>{t('settings.appearanceTitle')}</h3>
        <p className="muted small">{t('settings.appearanceHelp')}</p>
      </div>
      <label className="field">
        <span>{t('settings.theme')}</span>
        <select
          value={theme}
          onChange={(event) => {
            const next = event.target.value as Theme;
            setThemeState(next);
            setTheme(next);
          }}
        >
          <option value="light">{t('theme.light')}</option>
          <option value="dark">{t('theme.dark')}</option>
          <option value="system">{t('theme.system')}</option>
        </select>
        <small className="muted">{t('settings.themeHelp')}</small>
      </label>
      <form className="form-grid" onSubmit={saveLanguage}>
        <label className="field span-2">
          <span>{t('settings.language')}</span>
          <select value={preferredLocale} onChange={(event) => setPreferredLocale(event.target.value as Locale)}>
            {(Object.keys(localeNames) as Locale[]).map((code) => (
              <option key={code} value={code}>{localeNames[code]}</option>
            ))}
          </select>
          <small className="muted">{t('settings.languageHelp')}</small>
        </label>
        <div className="form-actions span-2">
          <button className="btn btn-primary" disabled={busy || preferredLocale === ((me.locale as Locale) || locale)}>
            {t('settings.saveLanguage')}
          </button>
        </div>
      </form>
    </div>
  );
}

function ProfileTab({
  me,
  onMeUpdated,
  onNotice,
}: {
  me: User;
  onMeUpdated: (user: User) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { locale, setLocale, t } = useI18n();
  const [name, setName] = useState(me.name);
  const [username, setUsername] = useState(me.username ?? '');
  const [avatar, setAvatar] = useState(me.avatar);
  const [preferredLocale, setPreferredLocale] = useState<Locale>((me.locale as Locale) || locale);
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const [avatarError, setAvatarError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  async function chooseAvatar(file: File | undefined) {
    if (!file) return;
    setAvatarError('');
    if (!file.type.startsWith('image/')) {
      setAvatarError(t('settings.avatarTypeError'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setAvatarError(t('settings.avatarSizeError'));
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Could not read image'));
        element.src = url;
      });
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      const scale = Math.max(size / image.width, size / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size, size);
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      setAvatar(canvas.toDataURL('image/jpeg', 0.86));
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : t('settings.avatarTypeError'));
    } finally {
      URL.revokeObjectURL(url);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ user: User }>('/me', {
        method: 'PATCH',
        body: {
          name,
          username,
          avatar,
          locale: preferredLocale,
          ...(newPassword ? { currentPassword, newPassword } : {}),
        },
      });
      onMeUpdated({ ...me, ...result.user });
      setUsername(result.user.username ?? '');
      setLocale(preferredLocale);
      setCurrentPassword('');
      setNewPassword('');
      onNotice(t('settings.profileUpdated'), 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <form className="stack" onSubmit={save}>
      <div className="profile-preview">
        <Avatar name={name || me.name} avatar={avatar} size={64} />
        <div>
          <strong>{name || me.name}</strong>
          <div className="muted small">@{me.username} · {me.email} · {me.role}</div>
        </div>
      </div>
      <label className="field">
        <span>{t('settings.displayName')}</span>
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required />
      </label>
      <label className="field">
        <span>{t('auth.username')}</span>
        <input value={username} onChange={(event) => setUsername(event.target.value)} maxLength={31} autoCapitalize="none" spellCheck={false} required />
        <small className="muted">{t('settings.usernameHelp')}</small>
      </label>
      <div className="field">
        <span>{t('settings.avatar')}</span>
        <small className="muted">{t('settings.avatarHelp')}</small>
        <div className="avatar-choices">
          {AVATARS.map((colors) => (
            <button
              key={colors}
              type="button"
              className={`avatar-choice ${avatar === colors ? 'on' : ''}`}
              style={{
                background: `linear-gradient(135deg, ${colors.split(',')[0]}, ${colors.split(',')[1]})`,
              }}
              onClick={() => setAvatar(colors)}
              aria-label={t('settings.chooseAvatarColor')}
            />
          ))}
        </div>
        <div className="avatar-edit-actions">
          <button type="button" className="btn btn-ghost btn-small" onClick={() => fileRef.current?.click()}>
            {t('settings.uploadPhoto')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => void chooseAvatar(event.target.files?.[0])}
          />
          {avatar.startsWith('data:image/') ? (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setAvatar(AVATARS[0]!)}>
              {t('settings.removePhoto')}
            </button>
          ) : null}
        </div>
        {avatarError ? <div className="form-error">{avatarError}</div> : null}
      </div>
      <label className="field">
        <span>{t('settings.theme')}</span>
        <select
          value={theme}
          onChange={(event) => {
            const next = event.target.value as Theme;
            setThemeState(next);
            setTheme(next);
          }}
        >
          <option value="light">{t('theme.light')}</option>
          <option value="dark">{t('theme.dark')}</option>
          <option value="system">{t('theme.system')}</option>
        </select>
        <small className="muted">{t('settings.themeHelp')}</small>
      </label>
      <div className="form-grid">
        <label className="field">
          <span>Current password</span>
          <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
        </label>
        <label className="field">
          <span>New password (optional)</span>
          <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} autoComplete="new-password" />
        </label>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </form>
    <div className="profile-security">
      <MfaSection me={me} onMeUpdated={onMeUpdated} onNotice={onNotice} />
      <NotificationsSection me={me} onNotice={onNotice} />
      <SessionsSection onNotice={onNotice} />
    </div>
    </>
  );
}



const GAP_REASONS: Record<AnswerGap['reason'], string> = {
  no_source: 'No class material used',
  rejected: 'Draft rejected',
  not_helpful: 'Marked not helpful',
  failed: 'AI error',
};

function AnswerGaps({ onJump }: { onJump: (channelId: string, messageId: string) => void }) {
  const [days, setDays] = useState(7);
  const [gaps, setGaps] = useState<AnswerGap[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api<{ gaps: AnswerGap[] }>(`/admin/gaps?days=${days}`)
      .then((result) => {
        if (cancelled) return;
        setGaps(result.gaps);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  return (
    <div className="rules-box">
      <div className="gaps-head">
        <h4>What the AI could not answer well</h4>
        <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Period">
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>
      <p className="muted small">
        Add class materials that answer these to the knowledge base. “AI error” means the provider failed, not that
        material is missing.
      </p>
      {error ? <div className="form-error">{error}</div> : null}
      {gaps?.length ? (
        <ul className="gap-list">
          {gaps.map((gap) => (
            <li key={gap.questionMessageId}>
              <button className="link-btn" onClick={() => onJump(gap.channelId, gap.questionMessageId)}>
                {gap.question}
              </button>
              <span className="muted small">
                {GAP_REASONS[gap.reason]} · #{gap.channelName} · {fmtRelative(gap.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : gaps ? (
        <p className="small">Nothing in this period.</p>
      ) : null}
    </div>
  );
}

function QualityTab({ onJump }: { onJump: (channelId: string, messageId: string) => void }) {
  const [stats, setStats] = useState<QualityStats | null>(null);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setError('');
    api<QualityStats>('/admin/quality')
      .then(setStats)
      .catch((err) => setError(errorMessage(err)));
  }, [refreshKey]);

  if (error) return <div className="form-error">{error}</div>;
  if (!stats) {
    return (
      <div className="messages-loading"><span className="spinner" /> Loading quality metrics…</div>
    );
  }
  const approved = stats.drafts.approved ?? 0;
  const rejected = stats.drafts.rejected ?? 0;
  const totalDrafts = Object.values(stats.drafts).reduce((sum, value) => sum + value, 0);
  const decided = approved + rejected;
  const acceptance = decided ? Math.round((approved / decided) * 100) : 0;
  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>Answer quality &amp; usage</h3>
        <p className="muted small">
          AI acceptance, reuse, feedback, token use, and open questions. Counts come from the workspace database.
        </p>
      </div>
      <div className="metric-grid">
        <div className="metric-card"><span>Drafts created</span><strong>{totalDrafts}</strong></div>
        <div className="metric-card"><span>Accepted</span><strong>{approved}</strong></div>
        <div className="metric-card"><span>Rejected</span><strong>{rejected}</strong></div>
        <div className="metric-card"><span>Acceptance rate</span><strong>{acceptance}%</strong></div>
        <div className="metric-card"><span>Reused answers</span><strong>{stats.reuse}</strong></div>
        <div className="metric-card"><span>Unresolved questions</span><strong>{stats.openQuestions}</strong></div>
        <div className="metric-card"><span>Resolved questions</span><strong>{stats.resolvedQuestions}</strong></div>
        <div className="metric-card"><span>Chat tokens used</span><strong>{stats.tokensUsed.toLocaleString()}</strong></div>
        <div className="metric-card"><span>Helpful feedback</span><strong>{stats.feedback.helpful}</strong></div>
        <div className="metric-card"><span>Not helpful</span><strong>{stats.feedback.notHelpful}</strong></div>
      </div>
      <AnswerGaps onJump={onJump} />
      <p className="muted small">
        Feedback totals cover all published AI answers. Negative feedback is a useful signal to add missing
        knowledge-base material.
      </p>
      <button className="btn btn-ghost btn-small" onClick={() => setRefreshKey((key) => key + 1)}>
        Refresh metrics
      </button>
    </div>
  );
}

function EvalsTab({ onNotice }: { onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void }) {
  const [evals, setEvals] = useState<AiEval[]>([]);
  const [question, setQuestion] = useState('');
  const [keywords, setKeywords] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<{ question: string; score: number | null; hits: string[]; response: string } | null>(null);
  const [error, setError] = useState('');

  async function load() {
    try {
      const data = await api<{ evals: AiEval[] }>('/admin/evals');
      setEvals(data.evals);
    } catch (err) {
      setError(errorMessage(err));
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
      await api('/admin/evals', {
        body: {
          question,
          expectedKeywords: keywords.split(',').map((value) => value.trim()).filter(Boolean),
          tags: tags.split(',').map((value) => value.trim()).filter(Boolean),
        },
      });
      setQuestion('');
      setKeywords('');
      setTags('');
      await load();
      onNotice('Evaluation added.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function run(evaluation: AiEval) {
    setRunning(evaluation.id);
    setError('');
    try {
      const data = await api<{ score: number | null; hits: string[]; response: string }>(
        `/admin/evals/${evaluation.id}/run`,
        { method: 'POST' },
      );
      setResult({ question: evaluation.question, ...data });
      await load();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setRunning(null);
    }
  }

  async function remove(evaluation: AiEval) {
    if (!window.confirm('Delete this evaluation?')) return;
    await api(`/admin/evals/${evaluation.id}`, { method: 'DELETE' }).catch(() => undefined);
    await load();
  }

  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>AI evaluation</h3>
        <p className="muted small">
          Create golden questions with expected keywords, run them against the current knowledge base and provider,
          and track keyword coverage. This is a lightweight regression check, not an automated grading system.
        </p>
      </div>
      <form className="rules-box stack" onSubmit={create}>
        <div className="form-grid">
          <label className="field span-2">
            <span>Question</span>
            <input value={question} onChange={(event) => setQuestion(event.target.value)} required />
          </label>
          <label className="field">
            <span>Expected keywords (comma-separated)</span>
            <input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder="deadline, March 14, late penalty" />
          </label>
          <label className="field">
            <span>KB tag scopes</span>
            <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="cohort-1" />
          </label>
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button className="btn btn-primary btn-small" disabled={busy || !question.trim()}>
            {busy ? 'Adding…' : 'Add evaluation'}
          </button>
        </div>
      </form>

      <div className="eval-list">
        {evals.map((evaluation) => (
          <div className="eval-row" key={evaluation.id}>
            <div className="eval-main">
              <strong>{evaluation.question}</strong>
              <div className="muted small">
                {evaluation.expectedKeywords.join(', ') || 'No keywords'}
                {evaluation.tags.length ? ` · ${evaluation.tags.join(', ')}` : ''}
              </div>
              {evaluation.lastStatus ? (
                <div className="muted small">
                  Last run: {evaluation.lastStatus} · score {evaluation.lastScore ?? '—'}
                </div>
              ) : null}
            </div>
            <div className="group-actions">
              <button className="btn btn-ghost btn-small" onClick={() => void run(evaluation)} disabled={running === evaluation.id}>
                {running === evaluation.id ? 'Running…' : 'Run'}
              </button>
              <button className="icon-btn danger" onClick={() => void remove(evaluation)} title="Delete">
                <Icon name="trash" size={15} />
              </button>
            </div>
          </div>
        ))}
        {!evals.length ? <p className="muted small">No evaluations yet.</p> : null}
      </div>

      {result ? (
        <div className="rules-box eval-result">
          <h4>Last result · score {result.score ?? '—'}/100</h4>
          <p className="muted small">Keyword hits: {result.hits.join(', ') || 'none'}</p>
          <pre>{result.response}</pre>
        </div>
      ) : null}
    </div>
  );
}

function AuditTab() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError('');
    api<{ entries: AuditEntry[] }>('/admin/audit?limit=200')
      .then((result) => setEntries(result.entries))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [refreshKey]);

  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>Audit log</h3>
        <p className="muted small">
          Recent administrative and content actions. Secrets, message bodies, and provider keys are not logged here.
        </p>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading"><span className="spinner" /> Loading…</div>
      ) : entries.length ? (
        <div className="audit-list">
          {entries.map((entry) => (
            <div className="audit-row" key={entry.id}>
              <div>
                <strong>{entry.action}</strong>
                <span className="muted"> · {entry.actor || 'system'}</span>
                {entry.targetType ? (
                  <span className="muted small"> · {entry.targetType} {entry.targetId?.slice(0, 8)}</span>
                ) : null}
              </div>
              <span className="muted small">{fmtRelative(entry.createdAt)}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state small"><p>No audit entries yet.</p></div>
      )}
      <button className="btn btn-ghost btn-small" onClick={() => setRefreshKey((key) => key + 1)}>
        Refresh log
      </button>
    </div>
  );
}


function GroupsTab({
  onMembersChanged,
  onNotice,
}: {
  onMembersChanged: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    try {
      const [groupResult, userResult] = await Promise.all([
        api<{ groups: Group[] }>('/admin/groups'),
        api<{ users: User[] }>('/admin/users'),
      ]);
      setGroups(groupResult.groups);
      setUsers(userResult.users.filter((user) => user.role !== 'bot'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function reset() {
    setEditingId(null);
    setName('');
    setDescription('');
    setMemberIds([]);
    setError('');
  }

  function edit(group: Group) {
    setEditingId(group.id);
    setName(group.name);
    setDescription(group.description);
    setMemberIds(group.memberIds);
    setError('');
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = { name, description, memberIds };
      if (editingId) {
        await api(`/admin/groups/${editingId}`, { method: 'PATCH', body });
      } else {
        await api('/admin/groups', { body });
      }
      reset();
      await load();
      onMembersChanged();
      onNotice('Group saved.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(group: Group) {
    if (!window.confirm(`Delete the group “${group.name}”? Private channels bound only to this group will lose those members.`)) return;
    try {
      await api(`/admin/groups/${group.id}`, { method: 'DELETE' });
      if (editingId === group.id) reset();
      await load();
      onMembersChanged();
      onNotice('Group deleted.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>Groups &amp; private access</h3>
        <p className="muted small">
          Groups control access to private channels. Admins always retain access. Group members and channel bindings
          take effect immediately.
        </p>
      </div>

      <div className="group-list">
        {groups.map((group) => (
          <div className="group-row" key={group.id}>
            <div>
              <strong>{group.name}</strong>
              <div className="muted small">
                {group.memberIds.length} members · {group.channelIds.length} private channels
                {group.description ? ` · ${group.description}` : ''}
              </div>
            </div>
            <div className="group-actions">
              <button className="btn btn-ghost btn-small" onClick={() => edit(group)}>Edit</button>
              <button className="btn btn-ghost btn-small" onClick={() => void remove(group)}>Delete</button>
            </div>
          </div>
        ))}
        {!groups.length ? <p className="muted small">No groups yet.</p> : null}
      </div>

      <form className="rules-box" onSubmit={save}>
        <h4>{editingId ? 'Edit group' : 'Create a group'}</h4>
        <div className="form-grid">
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} required placeholder="e.g. Cohort A, Project Team, Support" />
          </label>
          <label className="field">
            <span>Description</span>
            <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
          </label>
        </div>
        <div className="field">
          <span>Members</span>
          <div className="member-pick-list compact">
            {users.map((user) => (
              <label className={`member-pick ${memberIds.includes(user.id) ? 'on' : ''}`} key={user.id}>
                <input
                  type="checkbox"
                  checked={memberIds.includes(user.id)}
                  onChange={() =>
                    setMemberIds((current) =>
                      current.includes(user.id)
                        ? current.filter((id) => id !== user.id)
                        : [...current, user.id],
                    )
                  }
                />
                <Avatar name={user.name} avatar={user.avatar} size={26} />
                <span className="member-pick-name">{user.name} <span className="handle">@{user.username}</span></span>
              </label>
            ))}
          </div>
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          {editingId ? (
            <button type="button" className="btn btn-ghost" onClick={reset}>Cancel</button>
          ) : null}
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : editingId ? 'Save group' : 'Create group'}
          </button>
        </div>
      </form>
    </div>
  );
}

function SsoTab({ onNotice }: { onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void }) {
  const [form, setForm] = useState({
    enabled: false,
    issuer: '',
    clientId: '',
    clientSecret: '',
    scopes: 'openid email profile',
    allowCreate: true,
    allowedDomains: '',
  });
  const [summary, setSummary] = useState<SsoSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testResult, setTestResult] = useState('');

  useEffect(() => {
    api<{ sso: SsoSummary }>('/admin/sso')
      .then((result) => {
        setSummary(result.sso);
        setForm({
          enabled: result.sso.enabled,
          issuer: result.sso.issuer,
          clientId: result.sso.clientId,
          clientSecret: '',
          scopes: result.sso.scopes,
          allowCreate: result.sso.allowCreate,
          allowedDomains: result.sso.allowedDomains.join(', '),
        });
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  function extra() {
    return {
      enabled: form.enabled,
      issuer: form.issuer,
      clientId: form.clientId,
      clientSecret: form.clientSecret || undefined,
      scopes: form.scopes,
      allowCreate: form.allowCreate,
      allowedDomains: form.allowedDomains
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    };
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ sso: SsoSummary }>('/admin/sso', { method: 'PUT', body: extra() });
      setSummary(result.sso);
      setForm((current) => ({ ...current, clientSecret: '' }));
      onNotice('SSO settings saved.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setTesting(true);
    setError('');
    setTestResult('');
    try {
      const result = await api<{ discovery: { issuer: string; authorization_endpoint: string; token_endpoint: string } }>(
        '/admin/sso/test',
        { body: extra() },
      );
      setTestResult(`Discovery OK · ${result.discovery.issuer}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  return (
    <form className="stack" onSubmit={save}>
      <div className="settings-intro">
        <h3>Single sign-on (OIDC)</h3>
        <p className="muted small">
          Generic OpenID Connect: Google, Microsoft Entra, Okta, Keycloak, Authentik, and similar. Register this
          redirect URI with your identity provider:
        </p>
        <code className="mfa-secret">{summary?.redirectUri || `${window.location.origin}/api/auth/sso/callback`}</code>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={form.enabled} onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))} />
        <span>
          <strong>Enable SSO sign-in</strong>
          <small>Shows “Continue with SSO” on the sign-in page.</small>
        </span>
      </label>
      <div className="form-grid">
        <label className="field span-2">
          <span>Issuer URL</span>
          <input value={form.issuer} onChange={(event) => setForm((current) => ({ ...current, issuer: event.target.value }))} placeholder="https://idp.example.com/realms/academy" />
        </label>
        <label className="field">
          <span>Client ID</span>
          <input value={form.clientId} onChange={(event) => setForm((current) => ({ ...current, clientId: event.target.value }))} />
        </label>
        <label className="field">
          <span>Client secret {summary?.hasSecret ? '(saved; leave blank to keep)' : ''}</span>
          <input type="password" value={form.clientSecret} onChange={(event) => setForm((current) => ({ ...current, clientSecret: event.target.value }))} autoComplete="new-password" />
        </label>
        <label className="field">
          <span>Scopes</span>
          <input value={form.scopes} onChange={(event) => setForm((current) => ({ ...current, scopes: event.target.value }))} />
        </label>
        <label className="field">
          <span>Allowed email domains</span>
          <input value={form.allowedDomains} onChange={(event) => setForm((current) => ({ ...current, allowedDomains: event.target.value }))} placeholder="example.edu, company.com" />
        </label>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={form.allowCreate} onChange={(event) => setForm((current) => ({ ...current, allowCreate: event.target.checked }))} />
        <span>
          <strong>Create accounts on first SSO sign-in</strong>
          <small>New users are created as members. Existing accounts are matched by email.</small>
        </span>
      </label>
      {error ? <div className="form-error">{error}</div> : null}
      {testResult ? <div className="test-result">{testResult}</div> : null}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void test()} disabled={testing}>
          {testing ? 'Testing…' : 'Test discovery'}
        </button>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save SSO settings'}
        </button>
      </div>
      <p className="muted small">
        SSO users are treated as email-verified by the provider. Local TOTP 2FA is not applied to SSO sign-ins;
        enforce MFA at the identity provider. Passwords and existing sessions are unchanged.
      </p>
    </form>
  );
}

function EmailTab({
  me,
  onNotice,
}: {
  me: User;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const [form, setForm] = useState({
    host: '',
    port: '587',
    secure: false,
    username: '',
    password: '',
    fromName: 'Accord',
    fromEmail: '',
    enabled: true,
  });
  const [summary, setSummary] = useState<{
    configured: boolean;
    enabled: boolean;
    hasPassword: boolean;
  } | null>(null);
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [testError, setTestError] = useState('');

  useEffect(() => {
    api<{
      email: {
        configured: boolean;
        enabled: boolean;
        hasPassword: boolean;
        host: string;
        port: number;
        secure: boolean;
        username: string;
        fromName: string;
        fromEmail: string;
      };
    }>('/admin/email')
      .then((result) => {
        setSummary(result.email);
        setForm({
          host: result.email.host,
          port: String(result.email.port),
          secure: result.email.secure,
          username: result.email.username,
          password: '',
          fromName: result.email.fromName || 'Accord',
          fromEmail: result.email.fromEmail,
          enabled: result.email.enabled,
        });
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ email: typeof summary }>('/admin/email', {
        method: 'PUT',
        body: {
          host: form.host,
          port: Number(form.port) || 587,
          secure: form.secure,
          username: form.username,
          password: form.password || undefined,
          fromName: form.fromName,
          fromEmail: form.fromEmail,
          enabled: form.enabled,
        },
      });
      setSummary(result.email);
      setForm((current) => ({ ...current, password: '' }));
      onNotice('Email settings saved.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setTesting(true);
    setTestError('');
    try {
      await api('/admin/email/test', { body: { to: testTo.trim() || undefined } });
      onNotice(`Test email sent to ${testTo.trim() || me.email}.`, 'success');
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  return (
    <form className="stack" onSubmit={save}>
      <div className="settings-intro">
        <h3>Email &amp; password recovery</h3>
        <p className="muted small">
          Accord uses SMTP to send one-time password-reset links. Nothing else is emailed. The SMTP password is
          encrypted at rest and never returned to browsers. Email recovery is available on the sign-in page only after
          SMTP is configured and enabled.
        </p>
      </div>

      {!summary?.configured ? (
        <div className="kb-warning">
          <Icon name="warn" size={16} />
          <div>Password recovery emails are currently disabled. Configure SMTP below so users can reset forgotten passwords.</div>
        </div>
      ) : null}

      <div className="form-grid">
        <label className="field">
          <span>SMTP host</span>
          <input value={form.host} onChange={(event) => update('host', event.target.value)} placeholder="smtp.example.com" />
        </label>
        <label className="field">
          <span>Port</span>
          <input type="number" min={1} max={65535} value={form.port} onChange={(event) => update('port', event.target.value)} />
        </label>
        <label className="field">
          <span>Username</span>
          <input value={form.username} onChange={(event) => update('username', event.target.value)} placeholder="Usually the SMTP login" autoComplete="off" />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={form.password}
            onChange={(event) => update('password', event.target.value)}
            placeholder={summary?.hasPassword ? 'Saved password (leave blank to keep)' : 'SMTP password'}
            autoComplete="new-password"
          />
        </label>
        <label className="field">
          <span>From name</span>
          <input value={form.fromName} onChange={(event) => update('fromName', event.target.value)} placeholder="Accord" />
        </label>
        <label className="field">
          <span>From email</span>
          <input type="email" value={form.fromEmail} onChange={(event) => update('fromEmail', event.target.value)} placeholder="no-reply@example.com" />
        </label>
      </div>

      <label className="check-row">
        <input type="checkbox" checked={form.secure} onChange={(event) => update('secure', event.target.checked)} />
        <span>
          <strong>Use implicit TLS</strong>
          <small>Enable for port 465. Leave off for STARTTLS (typically port 587) or local relays.</small>
        </span>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={form.enabled} onChange={(event) => update('enabled', event.target.checked)} />
        <span>
          <strong>Enable password-reset emails</strong>
          <small>When off, users do not see the “Forgot password?” link and no reset emails are sent.</small>
        </span>
      </label>

      {error ? <div className="form-error">{error}</div> : null}

      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save email settings'}
        </button>
      </div>

      <div className="rules-box">
        <h4>Send a test email</h4>
        <p className="muted small">Uses the saved SMTP settings. Defaults to your account email.</p>
        <div className="inline-form">
          <input
            type="email"
            value={testTo}
            onChange={(event) => setTestTo(event.target.value)}
            placeholder={me.email || 'recipient@example.com'}
          />
          <button type="button" className="btn btn-ghost btn-small" onClick={() => void test()} disabled={testing}>
            {testing ? 'Sending…' : 'Test email'}
          </button>
        </div>
        {testError ? <div className="form-error">{testError}</div> : null}
      </div>
    </form>
  );
}

export type SettingsTab = 'ai' | 'rules' | 'members' | 'groups' | 'sso' | 'email' | 'quality' | 'evals' | 'audit' | 'workspace' | 'appearance' | 'profile';

export function SettingsModal({
  me,
  workspace,
  settings,
  providers,
  isAdmin,
  onClose,
  onNotice,
  onProvidersChange,
  onSettingsSaved,
  onMeUpdated,
  onMembersChanged,
  initialTab,
  onJump,
}: {
  onJump: (channelId: string, messageId: string) => void;
  me: User;
  workspace: WorkspaceInfo;
  settings: WorkspaceSettings;
  providers: ProvidersMap | null;
  isAdmin: boolean;
  onClose: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onProvidersChange: (providers: ProvidersMap) => void;
  onSettingsSaved: (settings: WorkspaceSettings) => void;
  onMeUpdated: (user: User) => void;
  onMembersChanged: () => void;
  initialTab?: SettingsTab;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? (isAdmin ? 'ai' : 'profile'));
  const [providerState, setProviderState] = useState<ProvidersMap | null>(providers);

  useEffect(() => {
    setProviderState(providers);
  }, [providers]);

  function providerChanged(kind: ProviderKind, summary: ProviderSummary) {
    const next = {
      ...(providerState ?? { chat: null, chatFallback: null, embedding: null, search: null }),
      [kind]: summary,
    };
    setProviderState(next);
    onProvidersChange(next);
  }

  return (
    <Modal
      title={t('settings.workspaceSettings')}
      subtitle={isAdmin ? t('settings.workspaceSettingsSubtitle') : t('settings.profileSubtitle')}
      onClose={onClose}
      size="lg"
    >
      <div className="settings-layout">
        <nav className="settings-nav">
          {isAdmin ? (
            <>
              <button className={tab === 'ai' ? 'on' : ''} onClick={() => setTab('ai')}>
                <Icon name="spark" size={16} /> {t('settings.ai')}
              </button>
              <button className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>
                <Icon name="lock" size={16} /> {t('settings.rules')}
              </button>
              <button className={tab === 'members' ? 'on' : ''} onClick={() => setTab('members')}>
                <Icon name="users" size={16} /> {t('settings.members')}
              </button>
              <button className={tab === 'groups' ? 'on' : ''} onClick={() => setTab('groups')}>
                <Icon name="users" size={16} /> {t('settings.groups')}
              </button>
              <button className={tab === 'sso' ? 'on' : ''} onClick={() => setTab('sso')}>
                <Icon name="lock" size={16} /> {t('settings.sso')}
              </button>
              <button className={tab === 'email' ? 'on' : ''} onClick={() => setTab('email')}>
                <Icon name="mail" size={16} /> Email recovery
              </button>
              <button className={tab === 'quality' ? 'on' : ''} onClick={() => setTab('quality')}>
                <Icon name="spark" size={16} /> {t('settings.quality')}
              </button>
              <button className={tab === 'evals' ? 'on' : ''} onClick={() => setTab('evals')}>
                <Icon name="check" size={16} /> {t('settings.evals')}
              </button>
              <button className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>
                <Icon name="file" size={16} /> {t('settings.audit')}
              </button>
              <button className={tab === 'workspace' ? 'on' : ''} onClick={() => setTab('workspace')}>
                <Icon name="gear" size={16} /> {t('settings.workspace')}
              </button>
            </>
          ) : null}
          <button className={tab === 'appearance' ? 'on' : ''} onClick={() => setTab('appearance')}>
            <Icon name="gear" size={16} /> {t('settings.appearance')}
          </button>
          <button className={tab === 'profile' ? 'on' : ''} onClick={() => setTab('profile')}>
            <Icon name="users" size={16} /> {t('settings.profile')}
          </button>
        </nav>

        <div className="settings-content">
          {tab === 'ai' && isAdmin ? (
            <div className="stack">
              <div className="settings-intro">
                <h3>Split model routing</h3>
                <p className="muted small">
                  Keep drafting, embeddings, and web search independent. Changing the chat model never touches your
                  vector index; changing the embedding model may require re-indexing for semantic search.
                </p>
              </div>
              {(['chat', 'chat_fallback', 'embedding', 'search'] as ProviderKind[]).map((kind) => (
                <ProviderForm
                  key={kind}
                  kind={kind}
                  summary={
                    kind === 'chat_fallback'
                      ? (providerState?.chatFallback ?? null)
                      : (providerState?.[kind as 'chat' | 'embedding' | 'search'] ?? null)
                  }
                  onSaved={providerChanged}
                  onNotice={onNotice}
                />
              ))}
            </div>
          ) : null}

          {tab === 'rules' && isAdmin ? (
            <RulesTab settings={settings} onSaved={onSettingsSaved} onNotice={onNotice} />
          ) : null}

          {tab === 'members' && isAdmin ? (
            <MembersTab me={me} onMembersChanged={onMembersChanged} onNotice={onNotice} />
          ) : null}

          {tab === 'groups' && isAdmin ? (
            <GroupsTab onMembersChanged={onMembersChanged} onNotice={onNotice} />
          ) : null}

          {tab === 'sso' && isAdmin ? <SsoTab onNotice={onNotice} /> : null}

          {tab === 'email' && isAdmin ? <EmailTab me={me} onNotice={onNotice} /> : null}

          {tab === 'quality' && isAdmin ? <QualityTab onJump={onJump} /> : null}

          {tab === 'evals' && isAdmin ? <EvalsTab onNotice={onNotice} /> : null}

          {tab === 'audit' && isAdmin ? <AuditTab /> : null}

          {tab === 'workspace' && isAdmin ? (
            <WorkspaceTab
              workspace={workspace}
              settings={settings}
              onSettingsSaved={onSettingsSaved}
              onNotice={onNotice}
            />
          ) : null}

          {tab === 'appearance' ? (
            <AppearanceTab me={me} onMeUpdated={onMeUpdated} onNotice={onNotice} />
          ) : null}

          {tab === 'profile' ? <ProfileTab me={me} onMeUpdated={onMeUpdated} onNotice={onNotice} /> : null}
        </div>
      </div>
    </Modal>
  );
}

