// Installing Accord as an app.
//   Android, desktop Chrome/Edge: the browser offers an install (beforeinstallprompt), and one tap installs.
//   iPhone/iPad: there is no install prompt; people add it from the Share menu ("Add to Home Screen").
//   Notifications on iPhone only work once it's added to the Home Screen (iOS 16.4+).
import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

/** Called once at start-up, before sign-in: the browser can offer the install while the login page is showing. */
export function listenForInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer = event as InstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    changed();
  });
}

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** A phone or tablet: where the install card is shown unasked. */
export const isMobile = () => isIos() || /Android/i.test(navigator.userAgent) || window.matchMedia?.('(pointer: coarse)').matches;

/** iOS browser other than Safari (Chrome, Firefox, Edge...): Share is in a different place. */
const iosOtherBrowser = () => /CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);

export type InstallWay = 'installed' | 'prompt' | 'ios' | 'none';

export function installWay(): InstallWay {
  if (isStandalone()) return 'installed';
  if (offer) return 'prompt';
  if (isIos()) return 'ios';
  return 'none';
}

/** The browser's own install dialog. Returns true if the person installed. */
export async function promptInstall(): Promise<boolean> {
  if (!offer) return false;
  const current = offer;
  try {
    await current.prompt();
    const choice = await current.userChoice;
    return choice.outcome === 'accepted';
  } catch {
    return false; // the browser may refuse; its own install button (address bar or menu) still works
  } finally {
    offer = null;
    changed();
  }
}

export function useInstall() {
  const [way, setWay] = useState<InstallWay>(installWay);
  useEffect(() => {
    const update = () => setWay(installWay());
    listeners.add(update);
    update();
    return () => { listeners.delete(update); };
  }, []);
  return { way, iosBrowser: iosOtherBrowser() ? 'other' as const : 'safari' as const };
}

// ---- the card shown unasked on phones: once, then again after 3 weeks if dismissed, at most 3 times ----
const KEY = 'accord-install-card';
interface CardMemory { dismissed: number; times: number }
const memory = (): CardMemory => {
  try { return { dismissed: 0, times: 0, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { dismissed: 0, times: 0 }; }
};
export function shouldShowCard(way: InstallWay): boolean {
  if ((way !== 'prompt' && way !== 'ios') || !isMobile()) return false;
  const m = memory();
  return m.times < 3 && Date.now() - m.dismissed > 21 * 86_400_000;
}
export function dismissCard(): void {
  const m = memory();
  try { localStorage.setItem(KEY, JSON.stringify({ dismissed: Date.now(), times: m.times + 1 })); } catch { /* private mode */ }
}

/** Opens the install guide from anywhere (notification settings, the welcome screen). */
export const openInstallGuide = () => window.dispatchEvent(new Event('accord:install-guide'));
