import { useI18n } from '../i18n';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { NotificationPrompt } from './NotificationPrompt';
import type { User } from '../types';

const NEW_FOR_MS = 14 * 24 * 60 * 60_000;
const key = (userId: string) => `accord.welcomed.${userId}`;

export function shouldWelcome(user: { id: string; createdAt?: number }): boolean {
  if (!user.createdAt || Date.now() - user.createdAt > NEW_FOR_MS) return false;
  try {
    return !localStorage.getItem(key(user.id));
  } catch {
    return false;
  }
}

export function markWelcomed(userId: string): void {
  try {
    localStorage.setItem(key(userId), '1');
  } catch {
    // Without storage the welcome is simply skipped next time.
  }
}

export function WelcomeModal({
  me,
  emailAvailable,
  workspaceName,
  questionChannel,
  tutorName,
  onAsk,
  onClose,
}: {
  me: User;
  emailAvailable: boolean;
  workspaceName: string;
  questionChannel: string | null;
  /** When the AI tutor is on, its name. */
  tutorName?: string | null;
  onAsk: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const steps = [
    ...(questionChannel
      ? [
          { icon: 'hash', text: t('welcome.ask', { channel: questionChannel }) },
          { icon: 'check', text: t('welcome.reviewed') },
        ]
      : []),
    ...(tutorName ? [{ icon: 'spark', text: t('welcome.tutor', { name: tutorName }) }] : []),
    { icon: 'book', text: t('welcome.library') },
  ];
  return (
    <Modal
      title={t('welcome.title', { workspace: workspaceName })}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            {t('welcome.later')}
          </button>
          {questionChannel ? (
            <button className="btn btn-primary" onClick={onAsk}>
              {t('welcome.askNow')}
            </button>
          ) : null}
        </>
      }
    >
      <ul className="welcome-steps">
        {steps.map((step) => (
          <li key={step.icon}>
            <Icon name={step.icon} size={18} />
            <span>{step.text}</span>
          </li>
        ))}
      </ul>
      <NotificationPrompt me={me} emailAvailable={emailAvailable} />
    </Modal>
  );
}
