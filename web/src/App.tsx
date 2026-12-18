import { useCallback, useEffect, useState } from 'react';
import { api } from './lib/api';
import { disconnectSocket } from './lib/socket';
import {
  LoginScreen,
  ResetPasswordScreen,
  SetupScreen,
  SuspendedScreen,
  TemporaryPasswordScreen,
  VerifyEmailPending,
  VerifyEmailScreen,
} from './components/Auth';
import { Workspace } from './components/Workspace';
import { hasStoredLocale, useI18n } from './i18n';
import { applyTheme, hasStoredTheme, watchSystemTheme, type Theme } from './theme';
import type { Bootstrap } from './types';

export default function App() {
  const { t, setLocale } = useI18n();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [failed, setFailed] = useState(false);
  const resetToken = new URLSearchParams(window.location.search).get('token');
  const isResetPath = window.location.pathname === '/reset-password';
  const isVerifyPath = window.location.pathname === '/verify-email';

  const load = useCallback(async () => {
    try {
      const next = await api<Bootstrap>('/bootstrap');
      setBoot(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => watchSystemTheme(), []);

  useEffect(() => {
    if (!boot?.theme || hasStoredTheme()) return;
    applyTheme(boot.theme as Theme);
  }, [boot?.theme]);

  useEffect(() => {
    const locale = boot?.user?.locale;
    if (locale) {
      setLocale(locale as 'en' | 'es' | 'fr' | 'ar');
      return;
    }
    if (!boot?.authenticated && boot?.locale && !hasStoredLocale()) {
      setLocale(boot.locale as 'en' | 'es' | 'fr' | 'ar');
    }
  }, [boot?.user?.locale, boot?.authenticated, boot?.locale, setLocale]);

  if (isResetPath) {
    return <ResetPasswordScreen token={resetToken} />;
  }

  if (isVerifyPath) {
    return <VerifyEmailScreen token={resetToken} />;
  }

  if (failed) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <h1>{t('app.unreachableTitle')}</h1>
          <p>{t('app.unreachableBody')}</p>
          <button className="btn btn-primary" onClick={() => void load()}>
            {t('app.retry')}
          </button>
        </div>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p>{t('app.loading')}</p>
      </div>
    );
  }

  if (!boot.authenticated) {
    return boot.needsSetup ? (
      <SetupScreen onDone={setBoot} />
    ) : (
      <LoginScreen
        workspaceName={boot.workspaceName}
        workspaceDisabled={boot.workspaceDisabled}
        passwordResetEnabled={boot.passwordResetEnabled}
        onDone={setBoot}
      />
    );
  }

  if (!boot.user?.emailVerified) {
    return (
      <VerifyEmailPending
        workspaceName={boot.workspace?.name || boot.workspaceName || 'Accord'}
        onReload={() => void load()}
        onSignedOut={() => {
          disconnectSocket();
          setBoot(null);
          void load();
        }}
      />
    );
  }

  if (boot.user.mustChangePassword) {
    return (
      <TemporaryPasswordScreen
        onDone={() => void load()}
        onSignedOut={() => {
          setBoot(null);
          void load();
        }}
      />
    );
  }

  if (boot.workspaceDisabled) {
    return (
      <SuspendedScreen
        workspaceName={boot.workspace?.name || boot.workspaceName || 'Workspace'}
        isAdmin={Boolean(boot.isAdmin)}
        onReload={() => void load()}
        onSignedOut={() => {
          disconnectSocket();
          setBoot(null);
          void load();
        }}
      />
    );
  }

  return (
    <Workspace
      boot={boot}
      onBootChange={setBoot}
      onSignedOut={() => {
        disconnectSocket();
        setBoot(null);
        void load();
      }}
    />
  );
}
