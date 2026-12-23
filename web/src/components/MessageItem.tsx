import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Attachment, Message, User } from '../types';
import { fmtTime, renderBody, formatBytes, safeUrl } from '../lib/format';
import { openLocalFile } from '../lib/opfs';
import { citationHref } from '../lib/files';
import { fmtClock } from '../lib/text';
import { Avatar } from './Avatar';
import { CoursePassages } from './CoursePassages';
import { Icon } from './Icon';
import { useI18n } from '../i18n';
import { InlineMessageEditor } from './InlineMessageEditor';

interface Props {
  message: Message;
  users: User[];
  me: User;
  online: Set<string>;
  grouped?: boolean;
  showThreadSummary?: boolean;
  hideActions?: boolean;
  hideThreadButton?: boolean;
  onReact: (message: Message, emoji: string) => void;
  onOpenThread?: (message: Message) => void;
  onEditMessage?: (messageId: string, body: string) => Promise<void>;
  onDeleteMessage?: (messageId: string) => Promise<void>;
  onResolveMessage?: (messageId: string, resolved: boolean) => Promise<void>;
  isAnnouncementChannel?: boolean;
  /** Show matching course material while this question is open. */
  showPassages?: boolean;
  /** The viewer owns this tutor chat, so AI answers offer "Ask a tutor". */
  tutorOwner?: boolean;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}

const QUICK_REACTIONS = ['👍', '✅', '🎉', '👀'];

export function MessageItem({
  message,
  users,
  me,
  online,
  grouped = false,
  showThreadSummary = true,
  hideActions = false,
  hideThreadButton = false,
  onReact,
  onOpenThread,
  onEditMessage,
  onDeleteMessage,
  onResolveMessage,
  isAnnouncementChannel = false,
  showPassages = false,
  tutorOwner = false,
  onNotice,
}: Props) {
  const [asking, setAsking] = useState(false);
  async function askTutor() {
    setAsking(true);
    try {
      await api(`/tutor/ask/${message.id}`, { method: 'POST' });
      onNotice(t('tutor.sentNotice'), 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setAsking(false);
    }
  }
  const { t } = useI18n();
  const author = message.author;
  const isBot = author?.role === 'bot';
  // Only needed when someone else has the same name.
  const sharedName =
    author && users.some((user) => user.id !== author.id && user.name === author.name)
      ? users.find((user) => user.id === author.id)?.username
      : undefined;
  const viaAI = Boolean(message.metadata?.viaAI) || message.kind === 'ai_answer';
  const approvedBy = message.metadata?.approvedBy;
  const isAIResponse = isBot || message.kind === 'ai_answer';
  const canEdit = Boolean(onEditMessage) && (message.userId === me.id || (me.role === 'admin' && message.kind === 'ai_answer'));
  const canDelete = Boolean(onDeleteMessage) && (message.userId === me.id || me.role === 'admin');
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState(message.feedback);
  const [ack, setAck] = useState(message.acknowledgements);
  const [resolving, setResolving] = useState(false);
  const [pinned, setPinned] = useState(Boolean(message.pinned));
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFeedback(message.feedback);
    setAck(message.acknowledgements);
    setPinned(Boolean(message.pinned));
  }, [message.feedback, message.acknowledgements, message.pinned]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  async function addToTestSet() {
    setMenuOpen(false);
    try {
      const result = await api<{ existed: boolean }>('/admin/evals/from-message', { body: { messageId: message.id } });
      onNotice(result.existed ? t('message.testSetAlready') : t('message.testSetAdded'), result.existed ? 'info' : 'success');
    } catch (error) {
      onNotice(errorMessage(error), 'warn');
    }
  }

  async function copyText() {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(message.body);
      onNotice('Copied to clipboard.', 'success');
    } catch {
      const area = document.createElement('textarea');
      area.value = message.body;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      onNotice(copied ? 'Copied to clipboard.' : 'Could not copy the message.', copied ? 'success' : 'warn');
    }
  }

  async function removeMessage() {
    setMenuOpen(false);
    if (!onDeleteMessage) return;
    if (!window.confirm(`Delete this ${isAIResponse ? 'response' : 'message'}?`)) return;
    try {
      await onDeleteMessage(message.id);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Could not delete the message.', 'warn');
    }
  }

  async function openOlderAttachment(attachment: Attachment) {
    if (attachment.sha256 && (await openLocalFile(attachment.sha256, attachment.name))) return;
    onNotice(
      'This file was sent before Accord stored files on the server. Only the sender may still have it, so ask them to send it again.',
      'info',
    );
  }

  async function sendFeedback(helpful: boolean) {
    try {
      const result = await api<{
        helpful: number;
        notHelpful: number;
        mine: boolean;
      }>(`/messages/${message.id}/feedback`, { body: { helpful } });
      setFeedback({ helpful: result.helpful, notHelpful: result.notHelpful, mine: result.mine });
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function acknowledge() {
    try {
      const result = await api<{ acknowledged: boolean; count: number }>(
        `/messages/${message.id}/ack`,
        { method: 'POST' },
      );
      setAck({ count: result.count, mine: true });
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function togglePin() {
    if (me.role !== 'admin' && !me.canReview) return;
    setMenuOpen(false);
    try {
      await api(`/messages/${message.id}/pin`, {
        method: pinned ? 'DELETE' : 'POST',
      });
      setPinned(!pinned);
      onNotice(pinned ? 'Message unpinned.' : 'Message pinned.', 'success');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function resolveQuestion() {
    if (!onResolveMessage || !message.questionState) return;
    setMenuOpen(false);
    setResolving(true);
    try {
      await onResolveMessage(message.id, message.questionState !== 'resolved');
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setResolving(false);
    }
  }

  return (
    <div
      id={`msg-${message.id}`}
      className={`msg ${grouped ? 'cont' : ''} ${isBot ? 'bot-msg' : ''} ${menuOpen ? 'menu-open' : ''}`}
      onContextMenu={(event) => {
        if (!hideActions && (canEdit || canDelete)) {
          event.preventDefault();
          setMenuOpen(true);
        }
      }}
    >
      {grouped ? (
        <span className="hover-time">{fmtTime(message.createdAt)}</span>
      ) : (
        <Avatar
          name={author?.name ?? 'Unknown'}
          avatar={author?.avatar}
          size={36}
          presence={author ? (online.has(author.id) ? 'online' : 'offline') : undefined}
          className="msg-avatar"
        />
      )}
      <div className="msg-body">
        {!grouped ? (
          <div className="msg-head">
            <span className="name">{author?.name ?? 'Unknown member'}</span>
            {sharedName ? <span className="handle">@{sharedName}</span> : null}
            {isBot ? <span className="bot-badge">BOT</span> : null}
            {message.metadata?.tutorReply ? (
              <span className="ai-tag checked" title={approvedBy ? t('tutor.checkedBy', { name: approvedBy.name }) : undefined}>
                {t('tutor.checked')}
              </span>
            ) : viaAI && message.metadata?.autoPublished ? (
              <span className="ai-tag unchecked" title={t('message.aiUncheckedHelp')}>{t('message.aiUnchecked')}</span>
            ) : viaAI ? (
              <span className="ai-tag" title={approvedBy ? `Approved by ${approvedBy.name}` : 'AI-assisted'}>
                {isBot ? `Approved by ${approvedBy?.name ?? 'an admin'}` : 'via Accord AI'}
              </span>
            ) : null}
            <span className="time">{fmtTime(message.createdAt)}</span>
            {message.editedAt ? <span className="app-tag">{t('message.edited')}</span> : null}
          </div>
        ) : null}
        {editing && onEditMessage ? (
          <InlineMessageEditor
            initialValue={message.body}
            label={isAIResponse ? 'response' : 'message'}
            onSave={async (body) => {
              await onEditMessage(message.id, body);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <div className="msg-text">{renderBody(message.body, users, message.id)}</div>
        )}

        {message.questionState ? (
          <div className={`question-state state-${message.questionState}`}>
            {message.questionState === 'open'
              ? t(message.questionStage ? `message.stage.${message.questionStage}` : 'message.openQuestion')
              : message.questionState === 'answered'
                ? t('message.answered')
                : t('message.resolved')}
          </div>
        ) : null}

        {showPassages && message.questionState === 'open' ? <CoursePassages message={message} /> : null}

        {message.metadata?.tutor && tutorOwner ? (
          <div className="tutor-ask">
            {message.metadata.tutorAsked ? (
              <span className="muted">
                <Icon name="check" size={14} /> {t('tutor.sent')}
              </span>
            ) : (
              <button type="button" className="btn btn-small btn-ghost" disabled={asking} onClick={() => void askTutor()}>
                {t('tutor.askTutor')}
              </button>
            )}
          </div>
        ) : null}

        {message.kind === 'ai_answer' && feedback ? (
          <div className="answer-feedback">
            <span>{t('message.didHelp')}</span>
            <button
              className={feedback.mine === true ? 'on' : ''}
              onClick={() => void sendFeedback(true)}
            >
              👍 {feedback.helpful}
            </button>
            <button
              className={feedback.mine === false ? 'on' : ''}
              onClick={() => void sendFeedback(false)}
            >
              👎 {feedback.notHelpful}
            </button>
          </div>
        ) : null}

        {isAnnouncementChannel && !message.threadParentId ? (
          <button
            className={`ack-btn ${ack?.mine ? 'on' : ''}`}
            onClick={() => void acknowledge()}
            disabled={ack?.mine}
          >
            {ack?.mine ? `${t('message.acknowledged')}${ack.count ? ` · ${ack.count}` : ''}` : `${t('message.acknowledge')}${ack?.count ? ` · ${ack.count}` : ''}`}
          </button>
        ) : null}

        {message.attachments.map((attachment) => {
          const content = (
            <>
              <span className="file-ico">
                <Icon name="file" size={18} />
              </span>
              <span className="file-meta">
                <span className="file-name">{attachment.name}</span>
                <span className="file-sub">
                  {formatBytes(attachment.size)}
                  {attachment.fileId ? '' : ' · on the sender’s device only'}
                </span>
              </span>
              <span className="file-open">
                <Icon name={attachment.fileId ? 'download' : 'lock'} size={15} />
              </span>
            </>
          );
          return attachment.fileId ? (
            <a
              className="file-card"
              key={attachment.id}
              href={`/api/files/${attachment.fileId}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {content}
            </a>
          ) : (
            <button className="file-card" key={attachment.id} onClick={() => void openOlderAttachment(attachment)}>
              {content}
            </button>
          );
        })}

        {Array.isArray(message.metadata?.citations) && message.metadata.citations.length ? (
          <details className="msg-citations">
            <summary>
              <Icon name="book" size={14} /> {message.metadata.citations.length} source
              {message.metadata.citations.length === 1 ? '' : 's'}
            </summary>
            <ul>
              {message.metadata.citations.map((citation) => (
                <li key={citation.label}>
                  <span className="cite-label">[{citation.label}]</span>{' '}
                  {citationHref(citation) ? (
                    <a href={citationHref(citation)!} target="_blank" rel="noreferrer noopener">
                      {citation.title}
                    </a>
                  ) : (
                    <span>{citation.title}</span>
                  )}
                  {citation.page ? <span className="cite-meta"> · page {citation.page}</span> : null}
                  {citation.start !== undefined && citation.start !== null ? (
                    <span className="cite-meta">
                      {' '}
                      · @ {fmtClock(citation.start)}
                    </span>
                  ) : null}
                  {citation.excerpt ? <p className="cite-excerpt">{citation.excerpt}</p> : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {message.reactions.length ? (
          <div className="reactions">
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                className={`reaction ${reaction.me ? 'me' : ''}`}
                onClick={() => onReact(message, reaction.emoji)}
                title={`${reaction.count} reaction${reaction.count === 1 ? '' : 's'}`}
              >
                <span className="e">{reaction.emoji}</span> {reaction.count}
              </button>
            ))}
          </div>
        ) : null}

        {showThreadSummary && message.replyCount > 0 && !message.threadParentId ? (
          <button className="thread-summary" onClick={() => onOpenThread?.(message)}>
            <Icon name="threads" size={15} />
            <span className="count">
              {message.replyCount} {message.replyCount === 1 ? 'reply' : 'replies'}
            </span>
            {message.lastReplyAt ? (
              <span className="last">Last reply {fmtTime(message.lastReplyAt)}</span>
            ) : null}
          </button>
        ) : null}
      </div>

      {!hideActions && !editing ? (
        <div className="msg-actions">
          {QUICK_REACTIONS.map((emoji) => (
            <button key={emoji} onClick={() => onReact(message, emoji)} title={`React ${emoji}`}>
              <span className="quick-emoji">{emoji}</span>
            </button>
          ))}
          {!message.threadParentId && !hideThreadButton ? (
            <button onClick={() => onOpenThread?.(message)} title={t('message.replyThread')}>
              <Icon name="threads" size={17} />
            </button>
          ) : null}
          <div className="msg-menu-wrap" ref={menuRef}>
            <button
              onClick={(event) => {
                event.stopPropagation();
                setMenuOpen((open) => !open);
              }}
              title={t('message.moreActions')}
            >
              <Icon name="more" size={17} />
            </button>
            {menuOpen ? (
              <div className="msg-menu" onClick={(event) => event.stopPropagation()}>
                {canEdit ? (
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      setEditing(true);
                    }}
                  >
                    <Icon name="edit" size={15} /> {isAIResponse ? t('message.editResponse') : t('message.editMessage')}
                  </button>
                ) : null}
                {message.questionState && onResolveMessage && (message.userId === me.id || me.role === 'admin' || me.canReview) ? (
                  <button onClick={() => void resolveQuestion()} disabled={resolving}>
                    <Icon name="check" size={15} />
                    {message.questionState === 'resolved' ? t('message.reopen') : t('message.markResolved')}
                  </button>
                ) : null}
                {(me.role === 'admin' || me.canReview) ? (
                  <button onClick={() => void togglePin()}>
                    <Icon name="pin" size={15} /> {pinned ? t('message.unpinMessage') : t('message.pinMessage')}
                  </button>
                ) : null}
                {me.role === 'admin' && !isAIResponse && message.body.trim() && message.kind !== 'system' ? (
                  <button onClick={() => void addToTestSet()} title={t('message.testSetHelp')}>
                    <Icon name="check" size={15} /> {t('message.addToTestSet')}
                  </button>
                ) : null}
                <button onClick={() => void copyText()}>
                  <Icon name="copy" size={15} /> {t('message.copyText')}
                </button>
                {canDelete ? (
                  <button className="danger" onClick={() => void removeMessage()}>
                    <Icon name="trash" size={15} /> {isAIResponse ? t('message.deleteResponse') : t('message.deleteMessage')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function messagePreview(message: Message): string {
  if (message.body) return message.body.slice(0, 90);
  if (message.attachments.length) return `Attachment: ${message.attachments[0]!.name}`;
  return 'Message';
}

