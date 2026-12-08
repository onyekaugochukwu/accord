import type { EphemeralNotice } from '../types';

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: EphemeralNotice[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind || 'info'}`}>
          <span>{toast.text}</span>
          <button onClick={() => onDismiss(toast.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

export function InlineNotices({
  notices,
  onDismiss,
}: {
  notices: EphemeralNotice[];
  onDismiss: (id: string) => void;
}) {
  if (!notices.length) return null;
  return (
    <div className="inline-notices">
      {notices.map((notice) => (
        <div key={notice.id} className={`inline-notice ${notice.kind || 'info'}`}>
          <span>{notice.text}</span>
          <button onClick={() => onDismiss(notice.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
