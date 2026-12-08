import { useEffect, useRef, useState } from 'react';
import type { User } from '../types';
import { readLocalBlob, storeLocalFile, type StoredAttachment } from '../lib/opfs';
import { encryptFile, uploadRelay } from '../lib/relay';
import { formatBytes } from '../lib/format';
import { Icon } from './Icon';
import { MarkdownToolbar } from './MarkdownToolbar';
import { useI18n } from '../i18n';

interface Props {
  users: User[];
  placeholder: string;
  compact?: boolean;
  onSubmit: (body: string, attachments: StoredAttachment[]) => Promise<void>;
  onTyping?: () => void;
  onError?: (message: string) => void;
  autoFocus?: boolean;
  channelId: string;
  canBroadcast?: boolean;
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
}: Props) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState<StoredAttachment[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [shareAcrossDevices, setShareAcrossDevices] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const broadcastToken = value.match(/(^|[^\w@])@(channel|here|all|everyone)\b/i)?.[2]?.toLowerCase();

  const mentionCandidates = users
    .filter((user) => user.role !== 'bot')
    .filter((user) => {
      if (!mentionQuery) return true;
      const term = mentionQuery.toLowerCase();
      return (
        user.name.toLowerCase().includes(term) ||
        user.name.split(/\s+/)[0]?.toLowerCase().startsWith(term)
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
    const firstName = user.name.split(/\s+/)[0] ?? user.name;
    insertAtCaret(`@${firstName} `, true);
    setMentionOpen(false);
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setAttaching(true);
    setError('');
    try {
      for (const file of [...files].slice(0, 5)) {
        const stored = await storeLocalFile(file);
        setPending((current) =>
          current.some((item) => item.sha256 === stored.sha256) ? current : [...current, stored].slice(0, 5),
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not store the file locally';
      setError(message);
      onError?.(message);
    } finally {
      setAttaching(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function send() {
    const body = value.trim();
    if ((!body && !pending.length) || busy) return;
    const broadcast = body.match(/(^|[^\w@])@(channel|here|all|everyone)\b/i)?.[2]?.toLowerCase();
    if (broadcast && !window.confirm(t('composer.broadcastConfirm', { token: `@${broadcast}` }))) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      let outgoing = pending;
      if (pending.length && shareAcrossDevices) {
        const shared: StoredAttachment[] = [];
        for (const attachment of pending) {
          const blob = await readLocalBlob(attachment.sha256);
          if (!blob) throw new Error(`Could not read ${attachment.name} for sharing`);
          const encrypted = await encryptFile(blob);
          const uploaded = await uploadRelay({
            channelId,
            name: attachment.name,
            mime: attachment.mime,
            data: encrypted.data,
          });
          shared.push({
            ...attachment,
            relayId: uploaded.relayId,
            relayKey: encrypted.key,
            relayIv: encrypted.iv,
            relayExpiresAt: uploaded.expiresAt,
          });
        }
        outgoing = shared;
      }
      await onSubmit(body, outgoing);
      setValue('');
      setPending([]);
      setMentionOpen(false);
      setEmojiOpen(false);
      setShareAcrossDevices(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Message failed to send';
      setError(message);
    } finally {
      setBusy(false);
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
              <span className="pending-file" key={attachment.sha256} title={t('composer.attachmentsLocal')}>
                <Icon name="file" size={14} />
                <span className="pending-name">{attachment.name}</span>
                <span className="pending-size">{formatBytes(attachment.size)}</span>
                <button
                  onClick={() =>
                    setPending((current) => current.filter((item) => item.sha256 !== attachment.sha256))
                  }
                  aria-label={`Remove ${attachment.name}`}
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
                <span className="mention-option-name">@{user.name.split(/\s+/)[0]}</span>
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
          <button className="tb" title={t('composer.attachLocal')} onClick={() => fileRef.current?.click()}>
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
      {pending.length ? (
        <label className="check-row composer-share">
          <input
            type="checkbox"
            checked={shareAcrossDevices}
            onChange={(event) => setShareAcrossDevices(event.target.checked)}
          />
          <span>
            <strong>{t('composer.shareDevices')}</strong>
            <small>
              {t('composer.shareHelp')}
            </small>
          </span>
        </label>
      ) : null}
      {attaching ? <div className="typing-line">{t('composer.storing')}</div> : null}
      {error ? <div className="composer-error">{error}</div> : null}
      {pending.length ? (
        <div className="composer-hint">{t('composer.attachmentsLocal')}</div>
      ) : null}
    </div>
  );
}
