import { useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Bootstrap, WorkspaceChoice } from '../types';
import { localeNames, useI18n, type Locale } from '../i18n';

function AuthLanguage() {
  const { locale, setLocale, t } = useI18n();
  return (
    <label className="auth-language">
      <span className="sr-only">{t('nav.language')}</span>
      <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
        {(Object.keys(localeNames) as Locale[]).map((code) => (
          <option key={code} value={code}>{localeNames[code]}</option>
        ))}
      </select>
    </label>
  );
}

export function AuthLogo() {
  return (
    <div className="auth-logo">
      <div className="auth-mark">A</div>
      <div className="auth-word">Accord</div>
    </div>
  );
}

export function SetupScreen({ onDone }: { onDone: (boot: Bootstrap) => void }) {
  const { locale, t } = useI18n();
  const [workspaceName, setWorkspaceName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const boot = await api<Bootstrap>('/setup', {
        body: { workspaceName, name, email, password, locale },
      });
      onDone(boot);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <AuthLanguage />
        <form className="auth-card" onSubmit={submit}>
          <h2>{t('auth.setupTitle')}</h2>
          <p className="muted">{t('auth.setupBody')}</p>
          <label className="field">
            <span>{t('auth.workspaceName')}</span>
            <input value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="Northwind Academy" autoFocus required />
          </label>
          <label className="field">
            <span>{t('auth.name')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sam Okafor" required />
          </label>
          <label className="field">
            <span>{t('auth.email')}</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="sam@example.com" required />
          </label>
          <label className="field">
            <span>{t('auth.password')}</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" minLength={8} required />
          </label>
          {error ? <div className="form-error">{error}</div> : null}
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? t('auth.creatingWorkspace') : t('auth.createWorkspace')}
          </button>
          <p className="auth-note">{t('auth.selfHostedNote')}</p>
        </form>
      </div>
    </div>
  );
}

/** Reads a join link (/join#code=…) or the two-factor step after single sign-on (/#mfa=…). */
function linkParam(name: 'code' | 'mfa'): string {
  return new URLSearchParams(window.location.hash.slice(1)).get(name) ?? '';
}

export function LoginScreen({
  workspaceName,
  workspaceDisabled = false,
  passwordResetEnabled = false,
  onDone: finish,
}: {
  workspaceName?: string;
  workspaceDisabled?: boolean;
  passwordResetEnabled?: boolean;
  onDone: (boot: Bootstrap) => void;
}) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<'login' | 'register'>(() => (linkParam('code') ? 'register' : 'login'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [inviteCode, setInviteCode] = useState(() => linkParam('code').toUpperCase());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(() => linkParam('mfa') || null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoWorkspaceId, setSsoWorkspaceId] = useState<string | null>(null);
  const [workspaceChoices, setWorkspaceChoices] = useState<WorkspaceChoice[] | null>(null);
  const [choiceToken, setChoiceToken] = useState<string | null>(null);

  useEffect(() => {
    api<{ enabled: boolean; workspaceId: string | null }>('/auth/sso/status')
      .then((result) => {
        setSsoEnabled(result.enabled);
        setSsoWorkspaceId(result.workspaceId);
      })
      .catch(() => undefined);
  }, []);

  function onDone(boot: Bootstrap) {
    window.history.replaceState(null, '', '/');
    finish(boot);
  }

  async function verifyMfa(event: React.FormEvent) {
    event.preventDefault();
    if (!mfaChallenge) return;
    setMfaBusy(true);
    setError('');
    try {
      await api('/auth/mfa', { body: { challengeToken: mfaChallenge, code: mfaCode } });
      const boot = await api<Bootstrap>('/bootstrap');
      onDone(boot);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setMfaBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mfaChallenge) return;
      if (mode === 'login') {
        const response = await api<
          | Bootstrap
          | { mfaRequired: true; challengeToken: string }
          | { workspaceChoices: WorkspaceChoice[]; challengeToken: string }
        >('/login', { body: { email, password } });
        if ('workspaceChoices' in response) {
          setWorkspaceChoices(response.workspaceChoices);
          setChoiceToken(response.challengeToken);
          setPassword('');
          return;
        }
        if ('mfaRequired' in response) {
          setMfaChallenge(response.challengeToken);
          setPassword('');
          return;
        }
        onDone(response);
      } else {
        const boot = await api<Bootstrap>('/register', {
          body: { email, password, name, username: username.trim() || undefined, inviteCode, locale },
        });
        onDone(boot);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function requestReset(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/forgot-password', { body: { email } });
      setForgotSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <AuthLanguage />
        {workspaceDisabled ? (
          <div className="auth-banner warn">
            {t('auth.disabledBanner')}
          </div>
        ) : null}
        <form className="auth-card" onSubmit={mfaChallenge ? verifyMfa : forgotMode ? requestReset : submit}>
          {workspaceChoices ? (
            <>
              <h2>{t('auth.chooseWorkspace')}</h2>
              <p className="muted">{t('auth.chooseWorkspaceBody')}</p>
              <div className="workspace-choice-list">
                {workspaceChoices.map((choice) => (
                  <button
                    type="button"
                    key={choice.userId}
                    className="workspace-choice"
                    onClick={async () => {
                      if (!choiceToken) return;
                      setError('');
                      try {
                        const result = await api<
                          Bootstrap | { mfaRequired: true; challengeToken: string }
                        >('/auth/select-workspace', {
                          body: { challengeToken: choiceToken, userId: choice.userId },
                        });
                        if ('mfaRequired' in result) {
                          setWorkspaceChoices(null);
                          setMfaChallenge(result.challengeToken);
                          return;
                        }
                        onDone(result);
                      } catch (err) {
                        setError(errorMessage(err));
                      }
                    }}
                  >
                    <span className="workspace-choice-mark">{choice.name.slice(0, 1).toUpperCase()}</span>
                    <span>
                      <strong>{choice.name}</strong>
                      <small>{choice.role === 'admin' ? 'Admin' : choice.role === 'moderator' ? 'Moderator' : 'Member'}</small>
                    </span>
                  </button>
                ))}
              </div>
              {error ? <div className="form-error">{error}</div> : null}
              <button
                type="button"
                className="auth-back"
                onClick={() => {
                  setWorkspaceChoices(null);
                  setChoiceToken(null);
                  setError('');
                }}
              >
                {t('auth.backToSignIn')}
              </button>
            </>
          ) : mfaChallenge ? (
            <>
              <h2>{t('auth.mfaTitle')}</h2>
              <p className="muted">
                {t('auth.mfaBody')}
              </p>
              <label className="field">
                <span>{t('auth.mfaCode')}</span>
                <input
                  value={mfaCode}
                  onChange={(event) => setMfaCode(event.target.value)}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  autoFocus
                  required
                />
              </label>
              {error ? <div className="form-error">{error}</div> : null}
              <button className="btn btn-primary btn-block" disabled={mfaBusy || !mfaCode.trim()}>
                {mfaBusy ? t('auth.verifying') : t('auth.verifyAndSignIn')}
              </button>
              <button
                type="button"
                className="auth-back"
                onClick={() => {
                  setMfaChallenge(null);
                  setMfaCode('');
                  setError('');
                }}
              >
                {t('auth.backToSignIn')}
              </button>
            </>
          ) : forgotMode ? (
            <>
              <h2>{t('auth.resetTitle')}</h2>
              <p className="muted">
                {t('auth.resetSubtitle')}
              </p>
              {forgotSent ? (
                <div className="auth-banner">
                  If an account exists for <strong>{email}</strong>, reset instructions have been sent. Check your
                  spam folder if it does not arrive within a few minutes.
                </div>
              ) : (
                <label className="field">
                  <span>{t('auth.email')}</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoFocus
                    required
                  />
                </label>
              )}
              {error ? <div className="form-error">{error}</div> : null}
              {!forgotSent ? (
                <button className="btn btn-primary btn-block" disabled={busy || !email.trim()}>
                  {busy ? t('auth.sending') : t('auth.sendReset')}
                </button>
              ) : null}
              <button
                type="button"
                className="auth-back"
                onClick={() => {
                  setForgotMode(false);
                  setForgotSent(false);
                  setError('');
                }}
              >
                {t('auth.backToSignIn')}
              </button>
            </>
          ) : (
            <>
              {!workspaceDisabled ? (
                <div className="auth-tabs">
                  <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>
                    {t('auth.signIn')}
                  </button>
                  <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>
                    {t('auth.register')}
                  </button>
                </div>
              ) : null}
              <h2>
                {mode === 'login'
                  ? workspaceName
                    ? t('auth.signInTo', { workspace: workspaceName })
                    : t('auth.signIn')
                  : t('auth.joinWorkspace')}
              </h2>
              {mode === 'register' && !workspaceDisabled ? (
                <>
                  <label className="field">
                    <span>{t('auth.name')}</span>
                    <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" autoFocus required />
                  </label>
                  <label className="field">
                    <span>{t('auth.usernameOptional')}</span>
                    <input value={username} onChange={(event) => setUsername(event.target.value)} maxLength={31} autoComplete="off" autoCapitalize="none" spellCheck={false} />
                    <small className="muted">{t('auth.usernameHelp')}</small>
                  </label>
                  <label className="field">
                    <span>{t('auth.inviteCode')}</span>
                    <input
                      value={inviteCode}
                      onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                      placeholder={t('auth.inviteCode')}
                      required
                    />
                  </label>
                </>
              ) : null}
              <label className="field">
                <span>{t('auth.email')}</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  autoFocus={mode === 'login'}
                  required
                />
              </label>
              <label className="field">
                <span>{t('auth.password')}</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                />
              </label>
              {mode === 'login' && passwordResetEnabled ? (
                <button
                  type="button"
                  className="auth-back"
                  onClick={() => {
                    setForgotMode(true);
                    setForgotSent(false);
                    setError('');
                  }}
                >
                  {t('auth.forgotPassword')}
                </button>
              ) : null}
              {error ? <div className="form-error">{error}</div> : null}
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? t('auth.pleaseWait') : mode === 'login' ? t('auth.signIn') : t('auth.createAccount')}
              </button>
              {mode === 'login' && ssoEnabled ? (
                <a
                  className="btn btn-ghost btn-block"
                  href={`/api/auth/sso/start${ssoWorkspaceId ? `?workspaceId=${encodeURIComponent(ssoWorkspaceId)}` : ''}`}
                >
                  {t('auth.sso')}
                </a>
              ) : null}
            </>
          )}
        </form>
      </div>
    </div>
  );
}

export function ResetPasswordScreen({ token }: { token: string | null }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!token) return;
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/auth/reset-password', { body: { token, password } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <AuthLanguage />
        <form className="auth-card" onSubmit={submit}>
          {!token ? (
            <>
              <h2>{t('auth.invalidResetLink')}</h2>
              <p className="muted">{t('auth.invalidResetBody')}</p>
              <button type="button" className="btn btn-primary btn-block" onClick={() => window.location.assign('/')}>
                {t('auth.backToSignIn')}
              </button>
            </>
          ) : done ? (
            <>
              <h2>{t('auth.passwordUpdated')}</h2>
              <p className="muted">{t('auth.passwordUpdatedBody')}</p>
              <button type="button" className="btn btn-primary btn-block" onClick={() => window.location.assign('/')}>
                {t('auth.signIn')}
              </button>
            </>
          ) : (
            <>
              <h2>{t('auth.resetTitle')}</h2>
              <p className="muted">{t('auth.resetLinkHelp')}</p>
              <label className="field">
                <span>{t('auth.newPassword')}</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
                  autoFocus
                  required
                />
              </label>
              <label className="field">
                <span>{t('auth.confirmPassword')}</span>
                <input
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  minLength={8}
                  required
                />
              </label>
              {error ? <div className="form-error">{error}</div> : null}
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? t('auth.updating') : t('auth.updatePassword')}
              </button>
              <button type="button" className="auth-back" onClick={() => window.location.assign('/')}>
                {t('auth.backToSignIn')}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

export function SuspendedScreen({
  workspaceName,
  isAdmin,
  onReload,
  onSignedOut,
}: {
  workspaceName: string;
  isAdmin: boolean;
  onReload: () => void;
  onSignedOut: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enable() {
    setBusy(true);
    setError('');
    try {
      await api('/admin/workspace/enable', { method: 'POST' });
      onReload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await api('/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    onSignedOut();
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <div className="auth-card">
          <span className="suspended-badge">{t('auth.workspaceDisabledBadge')}</span>
          <h2>{t('auth.workspaceDisabledTitle', { workspace: workspaceName })}</h2>
          <p className="muted">
            Members cannot access this workspace right now. Messages, knowledge-base content, and settings are
            retained indefinitely — disabling does not delete anything.
          </p>
          {isAdmin ? (
            <p className="muted">{t('auth.adminReenable')}</p>
          ) : (
            <p className="muted">{t('auth.contactAdmin')}</p>
          )}
          {error ? <div className="form-error">{error}</div> : null}
          {isAdmin ? (
            <button className="btn btn-primary btn-block" onClick={() => void enable()} disabled={busy}>
              {busy ? t('auth.reEnabling') : t('auth.reEnable')}
            </button>
          ) : null}
          <button type="button" className="auth-back" onClick={() => void signOut()}>
            {t('nav.logout')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function VerifyEmailScreen({ token }: { token: string | null }) {
  const { t } = useI18n();
  const [state, setState] = useState<'checking' | 'ok' | 'error'>('checking');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setState('error');
      setError('This verification link is missing its token.');
      return;
    }
    api('/auth/verify-email', { body: { token } })
      .then(() => setState('ok'))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Verification failed');
        setState('error');
      });
  }, [token]);

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <div className="auth-card">
          {state === 'checking' ? (
            <>
              <h2>{t('auth.verifyTitle')}</h2>
              <p className="muted">{t('auth.oneMoment')}</p>
            </>
          ) : state === 'ok' ? (
            <>
              <h2>{t('auth.emailVerified')}</h2>
              <p className="muted">{t('auth.emailConfirmed')}</p>
              <button className="btn btn-primary btn-block" onClick={() => window.location.assign('/')}>
                {t('auth.continue')}
              </button>
            </>
          ) : (
            <>
              <h2>{t('auth.verificationFailed')}</h2>
              <p className="muted">{error}</p>
              <button className="btn btn-primary btn-block" onClick={() => window.location.assign('/')}>
                {t('auth.backToSignIn')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function TemporaryPasswordScreen({ onDone, onSignedOut }: { onDone: () => void; onSignedOut: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError(t('temporary.mismatch'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/auth/temporary-password', { body: { password } });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <AuthLanguage />
        <form className="auth-card" onSubmit={submit}>
          <h2>{t('temporary.title')}</h2>
          <p className="muted">{t('temporary.body')}</p>
          <label className="field">
            <span>{t('auth.newPassword')}</span>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} autoComplete="new-password" autoFocus required />
          </label>
          <label className="field">
            <span>{t('temporary.confirm')}</span>
            <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={8} autoComplete="new-password" required />
          </label>
          {error ? <div className="form-error">{error}</div> : null}
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? t('auth.pleaseWait') : t('temporary.save')}
          </button>
          <button
            type="button"
            className="auth-back"
            onClick={() => void api('/logout', { method: 'POST' }).catch(() => undefined).then(onSignedOut)}
          >
            {t('nav.logout')}
          </button>
        </form>
      </div>
    </div>
  );
}

export function VerifyEmailPending({
  workspaceName,
  onReload,
  onSignedOut,
}: {
  workspaceName: string;
  onReload: () => void;
  onSignedOut: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function resend() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/auth/resend-verification', { method: 'POST' });
      setMessage(t('auth.resendSent'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send verification email');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await api('/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    onSignedOut();
  }

  return (
    <div className="auth-page auth-page-simple">
      <div className="auth-panel auth-panel-center">
        <AuthLogo />
        <div className="auth-card">
          <span className="suspended-badge">{t('auth.emailVerification')}</span>
          <h2>{t('auth.verifyEmailToContinue')}</h2>
          <p className="muted">
            {t('auth.verifyEmailSent', { workspace: workspaceName })}
          </p>
          {message ? <div className="auth-banner">{message}</div> : null}
          {error ? <div className="form-error">{error}</div> : null}
          <button className="btn btn-primary btn-block" onClick={() => void resend()} disabled={busy}>
            {busy ? t('auth.sending') : t('auth.resend')}
          </button>
          <button className="btn btn-ghost btn-block" onClick={onReload}>
            I have verified my email
          </button>
          <button type="button" className="auth-back" onClick={() => void signOut()}>
            {t('nav.logout')}
          </button>
        </div>
      </div>
    </div>
  );
}
