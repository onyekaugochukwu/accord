const PREFIX = 'accord.unsent.';

export interface UnsentMessage {
  text: string;
  anonymous: boolean;
}

/** What someone typed but did not send. The choice to stay anonymous is kept with it. */
export function readUnsent(key: string): UnsentMessage {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + key) ?? '{}') as Partial<UnsentMessage>;
    return { text: typeof saved.text === 'string' ? saved.text : '', anonymous: saved.anonymous === true };
  } catch {
    return { text: '', anonymous: false };
  }
}

export function saveUnsent(key: string, change: Partial<UnsentMessage>): void {
  const next = { ...readUnsent(key), ...change };
  try {
    if (next.text || next.anonymous) localStorage.setItem(PREFIX + key, JSON.stringify(next));
    else localStorage.removeItem(PREFIX + key);
  } catch {
    // Storage is full or turned off, so the text only lasts until the page closes.
  }
}

/** Called when signing out, because school computers are shared. */
export function forgetUnsent(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}
