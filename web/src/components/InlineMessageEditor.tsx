import { useEffect, useRef, useState } from 'react';
import { MarkdownToolbar, dropEmptyMarks } from './MarkdownToolbar';
import { useI18n } from '../i18n';

export function InlineMessageEditor({
  initialValue,
  label,
  onSave,
  onCancel,
}: {
  initialValue: string;
  label: string;
  onSave: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.focus();
    const end = element.value.length;
    element.setSelectionRange(end, end);
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 260)}px`;
  }, []);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 260)}px`;
  }, [value]);

  async function save() {
    const body = dropEmptyMarks(value).trim();
    if (!body || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not update the ${label.toLowerCase()}`);
      setBusy(false);
    }
  }

  return (
    <div className="inline-editor">
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void save();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
        rows={3}
        aria-label={`Edit ${label.toLowerCase()}`}
      />
      <div className="composer-toolbar inline-editor-toolbar">
        <MarkdownToolbar textareaRef={textareaRef} value={value} onChange={setValue} />
        <span className="inline-editor-hint">{t('markdown.label')}</span>
        <span className="grow" />
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary btn-small"
          onClick={() => void save()}
          disabled={busy || !value.trim()}
        >
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
    </div>
  );
}
