import type { NotificationPreferences, User } from '../types';
import { api } from './api';

export type PushState = 'on' | 'off' | 'denied' | 'unsupported';

export async function currentPushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'default') return 'off';
  try {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.pushManager.getSubscription()) ? 'on' : 'off';
  } catch {
    return 'unsupported';
  }
}

function keyToBytes(key: string): Uint8Array {
  const padded = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

/** Asks for permission and registers this browser. What it is told about is set by the preferences. */
export async function subscribeToPush(): Promise<PushState> {
  if ((await currentPushState()) === 'unsupported') return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const { publicKey } = await api<{ publicKey: string }>('/push/public-key');
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyToBytes(publicKey) as BufferSource,
    }));
  const json = subscription.toJSON();
  await api('/push/subscribe', {
    body: { endpoint: subscription.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } },
  });
  return 'on';
}

export type Delivery = 'email' | 'push';

export function anyTopicOn(prefs: NotificationPreferences, by: Delivery): boolean {
  return (['Answers', 'Replies', 'Mentions', 'Announcements', 'Drafts'] as const).some((topic) => prefs[`${by}${topic}`]);
}

/** Turns on everything that concerns this person, and leaves the other way of delivery as it is. */
export async function turnOnTopics(by: Delivery, me: User): Promise<NotificationPreferences> {
  const { preferences } = await api<{ preferences: NotificationPreferences }>('/me/notification-preferences');
  const result = await api<{ preferences: NotificationPreferences }>('/me/notification-preferences', {
    method: 'PUT',
    body: {
      ...preferences,
      [`${by}Answers`]: true,
      [`${by}Replies`]: true,
      [`${by}Mentions`]: true,
      [`${by}Announcements`]: true,
      ...(me.role === 'admin' || me.canReview ? { [`${by}Drafts`]: true } : {}),
    },
  });
  return result.preferences;
}
