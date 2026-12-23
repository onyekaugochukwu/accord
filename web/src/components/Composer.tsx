import { useEffect, useRef, useState } from 'react';
import type { User } from '../types';
import { fileLimits, tooLargeMessage, uploadFile, type UploadedFile } from '../lib/files';
import { formatBytes } from '../lib/format';
import { readUnsent, saveUnsent } from '../lib/drafts';
import { Icon } from './Icon';
import { MarkdownToolbar, dropEmptyMarks } from './MarkdownToolbar';
import { useI18n } from '../i18n';

interface PendingFile {
  key: string;
  file: File;
  /** Set once uploaded, so retrying a failed send does not upload again. */
  uploaded?: UploadedFile & { channelId: string };
}

interface Props {
  users: User[];
  placeholder: string;
  compact?: boolean;
  onSubmit: (body: string, attachments: UploadedFile[]) => Promise<void>;
  onTyping?: () => void;
  onError?: (message: string) => void;
  autoFocus?: boolean;
  channelId: string;
  canBroadcast?: boolean;
  /** Where unsent text is kept. Also pass it as `key`, so each conversation has its own box. */
  unsentKey: string;
  onTextChange?: (text: string) => void;
}

const EMOJIS = ['😀', '👍', '✅', '🎉', '🚀', '👀', '💜', '🙌', '🔥', '❤️', '🤔', '😅'];

export function Composer({
  users,
  placeholder,
  compact = false,
  onSubmit,
  onTyping,
  onError,
  autoFocus,
  channelId,
  canBroadcast = false,
  unsentKey,
  onTextChange,
}: Props) {
  const { t } = useI18n();
  const [value, setValue] = useState(() => readUnsent(unsentKey).text);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const broadcastToken = value.match(/(^|[^\w@])@(channel|here|all|everyone)\b/i)?.[2]?.toLowerCase();

  const mentionCandidates = users
    .filter((user) => user.role !== 'bot' && !user.disabled)
    .filter((user) => {
      if (!mentionQuery) return true;
      const term = mentionQuery.toLowerCase();
      return (
        user.name.toLowerCase().includes(term) ||
        user.username?.startsWith(term)
      );
    })
    .slice(0, 7);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  }, [value]);

  useEffect(() => {
    saveUnsent(unsentKey, { text: value });
    onTextChange?.(value);
  }, [unsentKey, value, onTextChange]);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  function updateMentionState(nextValue: string, caret: number) {
    const before = nextValue.slice(0, caret);
    const at = before.lastIndexOf('@');
    if (at === -1) {
      setMentionOpen(false);
      return;
    }
    const between = before.slice(at);
    if (/\s/.test(between) || between.length > 40) {
      setMentionOpen(false);
      return;
    }
    setMentionQuery(between.slice(1));
    setMentionOpen(true);
  }

  function handleChange(event: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = event.target.value;
    setValue(next);
    updateMentionState(next, event.target.selectionStart ?? next.length);
    onTyping?.();
  }

  function insertAtCaret(textToInsert: string, replaceToCaret = false) {
    const textarea = textareaRef.current;
    const caret = textarea?.selectionStart ?? value.length;
    let start = caret;
    if (replaceToCaret) {
      const before = value.slice(0, caret);
      const at = before.lastIndexOf('@');
      if (at !== -1) start = at;
    }
    const next = value.slice(0, start) + textToInsert + value.slice(caret);
    setValue(next);
    requestAnimationFrame(() => {
      const position = start + textToInsert.length;
      textarea?.focus();
      textarea?.setSelectionRange(position, position);
    });
  }

  function chooseMention(user: User) {
    insertAtCaret(`@${user.username ?? user.name} `, true);
    setMentionOpen(false);
  }

  async function handleFiles(files: FileList | null) {
    // Copied first: clearing the input below also empties the live FileList.
    const picked = [...(files ?? [])];
    if (fileRef.current) fileRef.current.value = '';
    if (!picked.length) return;
    setError('');
    try {
      const limits = await fileLimits();
      const tooLarge = picked.map((file) => tooLargeMessage(file, limits)).find(Boolean);
      if (tooLarge) throw new Error(tooLarge);
      const added = picked.map((file) => ({ key: crypto.getRandomValues(new Uint32Array(2)).join('-'), file }));
      setPending((current) => [...current, ...added].slice(0, 5));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not attach the file';
      setError(message);
      onError?.(message);
    }
  }

  async function send() {
    const body = dropEmptyMarks(value).trim();
    if ((!body && !pending.length) || busy) return;
    const broadcast = body.match(/(^|[^\w@])@(channel|here|all|everyone)\b/i)?.[2]?.toLowerCase();
    if (broadcast && !window.confirm(t('composer.broadcastConfirm', { token: `@${broadcast}` }))) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const outgoing: UploadedFile[] = [];
      setUploading(pending.length > 0);
      for (const item of pending) {
        let uploaded = item.uploaded;
        if (uploaded?.channelId !== channelId) {
          uploaded = { ...(await uploadFile(item.file, { purpose: 'attachment', channelId })), channelId };
          const done = uploaded;
          setPending((current) =>
            current.map((entry) => (entry.key === item.key ? { ...entry, uploaded: done } : entry)),
          );
        }
        outgoing.push(uploaded);
      }
      await onSubmit(body, outgoing);
      // Also here, because this box is gone if they opened another conversation while it was sending.
      saveUnsent(unsentKey, { text: '' });
      setValue('');
      setPending([]);
      setMentionOpen(false);
      setEmojiOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Message failed to send';
      setError(message);
    } finally {
      setBusy(false);
      setUploading(false);
    }
  }

  return (
    <div className={`composer-wrap ${compact ? 'compact' : ''}`}>
      <div className="composer">
        {broadcastToken ? (
          <div className={`composer-broadcast-warning ${canBroadcast ? '' : 'denied'}`}>
            <Icon name="warn" size={14} />
            {canBroadcast
              ? t('composer.broadcastWarning', { token: `@${broadcastToken}` })
              : t('composer.broadcastDenied')}
          </div>
        ) : null}

        {pending.length ? (
          <div className="pending-attachments">
            {pending.map((attachment) => (
              <span className="pending-file" key={attachment.key}>
                <Icon name="file" size={14} />
                <span className="pending-name">{attachment.file.name}</span>
                <span className="pending-size">{formatBytes(attachment.file.size)}</span>
                <button
                  onClick={() =>
                    setPending((current) => current.filter((item) => item.key !== attachment.key))
                  }
                  aria-label={`Remove ${attachment.file.name}`}
                  disabled={busy}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          value={value}
          placeholder={placeholder}
          onChange={handleChange}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !(event.nativeEvent as KeyboardEvent).isComposing) {
              event.preventDefault();
              void send();
            }
            if (event.key === 'Escape') {
              setMentionOpen(false);
              setEmojiOpen(false);
            }
          }}
          onBlur={() => setTimeout(() => setMentionOpen(false), 150)}
          aria-label={placeholder}
        />

        {mentionOpen ? (
          <div className="composer-popover mention-popover">
            <div className="popover-title">{t('composer.mentionTitle')}</div>
            {mentionCandidates.map((user) => (
              <button
                key={user.id}
                className="mention-option"
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseMention(user);
                }}
              >
                <span className="mention-option-name">
                  {user.name} <span className="handle">@{user.username}</span>
                </span>
                <span className="mention-option-role">{user.role === 'admin' ? 'admin' : 'member'}</span>
              </button>
            ))}
            {!mentionCandidates.length ? <div className="popover-empty">{t('composer.noMatches')}</div> : null}
            <div className="popover-hint">{t('composer.mentionHint')}</div>
          </div>
        ) : null}

        {emojiOpen ? (
          <div className="composer-popover emoji-popover">
            {EMOJIS.map((emoji) => (
              <button
                key={emoji}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insertAtCaret(emoji);
                  setEmojiOpen(false);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        ) : null}

        <div className="composer-toolbar">
          <button className="tb" title={t('composer.attach')} onClick={() => fileRef.current?.click()}>
            <Icon name="paperclip" size={17} />
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(event) => void handleFiles(event.target.files)}
          />
          <span className="sep" />
          <MarkdownToolbar textareaRef={textareaRef} value={value} onChange={setValue} />
          <span className="grow" />
          <button className="tb" title={t('composer.mentionTitle')} onClick={() => insertAtCaret('@')}>
            <Icon name="at" size={17} />
          </button>
          <button className="tb" title={t('composer.emoji')} onClick={() => setEmojiOpen((open) => !open)}>
            <Icon name="smile" size={17} />
          </button>
          <button
            className={`send-btn ${!value.trim() && !pending.length ? 'disabled' : ''}`}
            onClick={() => void send()}
            disabled={busy || (!value.trim() && !pending.length)}
            title={t('composer.send')}
          >
            <Icon name="send" size={16} />
          </button>
        </div>
      </div>
      {uploading ? <div className="typing-line">{t('composer.uploading')}</div> : null}
      {error ? <div className="composer-error">{error}</div> : null}
      {pending.length ? (
        <div className="composer-hint">{t('composer.attachmentsStored')}</div>
      ) : null}
    </div>
  );
}
