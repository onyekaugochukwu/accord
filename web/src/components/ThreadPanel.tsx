import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Channel, Draft, EphemeralNotice, Message, User, WorkspaceSettings } from '../types';
import type { UploadedFile } from '../lib/files';
import { Composer } from './Composer';
import { DraftCard } from './DraftCard';
import { Icon } from './Icon';
import { MessageItem } from './MessageItem';
import { InlineNotices } from './Toasts';
import { useI18n } from '../i18n';

interface Props {
  channel: Channel;
  thread: { parent: Message; replies: Message[]; draft: Draft | null } | null;
  loading: boolean;
  users: User[];
  me: User;
  online: Set<string>;
  settings: WorkspaceSettings | null;
  isAdmin: boolean;
  canReview: boolean;
  canBroadcast: boolean;
  notices: EphemeralNotice[];
  onClose: () => void;
  onSendReply: (body: string, attachments: UploadedFile[]) => Promise<void>;
  onReact: (message: Message, emoji: string) => void;
  onEditMessage: (messageId: string, body: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onResolveMessage: (messageId: string, resolved: boolean) => Promise<void>;
  onDraftChange: (draft: Draft) => void;
  onDismissNotice: (id: string) => void;
  onTyping: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onJump: (channelId: string, messageId: string) => void;
}

export function ThreadPanel({
  channel,
  thread,
  loading,
  users,
  me,
  online,
  settings,
  isAdmin,
  canReview,
  canBroadcast,
  notices,
  onClose,
  onSendReply,
  onReact,
  onEditMessage,
  onDeleteMessage,
  onResolveMessage,
  onDraftChange,
  onDismissNotice,
  onTyping,
  onNotice,
  onJump,
}: Props) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [summary, setSummary] = useState<{ text: string; replies: number } | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const threadNotices = thread
    ? notices.filter((notice) => notice.threadId === thread.parent.id)
    : [];

  useEffect(() => {
    setSummary(null);
    setSummaryError('');
    setSummaryBusy(false);
  }, [thread?.parent.id]);

  async function summarize() {
    if (!thread) return;
    setSummaryBusy(true);
    setSummaryError('');
    try {
      const result = await api<{ summary: string; replies: number }>(
        `/channels/${channel.id}/thread/${thread.parent.id}/summarize`,
        { method: 'POST' },
      );
      setSummary({ text: result.summary, replies: result.replies });
    } catch (err) {
      setSummaryError(errorMessage(err));
    } finally {
      setSummaryBusy(false);
    }
  }

  return (
    <aside className="thread">
      <header className="thread-head">
        <span className="thread-head-icon">
          <Icon name="threads" size={18} />
        </span>
        <div className="titles">
          <span className="t1">{t('thread.title')}</span>
          <span className="t2">{channel.isTutor ? t('tutor.privateChat') : `# ${channel.name}`}</span>
        </div>
        {thread?.replies.length ? (
          <button className="btn btn-ghost btn-small thread-summarize" onClick={() => void summarize()} disabled={summaryBusy}>
            <Icon name="spark" size={15} /> {summaryBusy ? t('thread.summarizing') : t('thread.summarize')}
          </button>
        ) : null}
        <button className="icon-btn" onClick={onClose} title={t('thread.close')}>
          <Icon name="close" size={17} />
        </button>
      </header>

      <div className="thread-scroll" ref={scrollRef}>
        {loading ? (
          <div className="messages-loading">
            <span className="spinner" /> Loading thread…
          </div>
        ) : thread ? (
          <>
            <div className="thread-parent">
              <MessageItem
                message={thread.parent}
                users={users}
                me={me}
                online={online}
                showThreadSummary={false}
                hideThreadButton
                showPassages
                onReact={onReact}
                onEditMessage={onEditMessage}
                onDeleteMessage={onDeleteMessage}
                onResolveMessage={onResolveMessage}
                isAnnouncementChannel={channel.isAnnouncements}
                onNotice={onNotice}
              />
            </div>

            {summaryError ? <div className="form-error thread-summary-error">{summaryError}</div> : null}
            {summary ? (
              <div className="thread-summary ai-summary">
                <div className="thread-summary-head">
                  <span><Icon name="spark" size={15} /> {t('thread.summary')}</span>
                  <span className="muted small">{t('thread.summaryReplies', { count: summary.replies })}</span>
                  <button className="icon-btn" onClick={() => setSummary(null)} title={t('thread.summaryClose')}>
                    <Icon name="close" size={14} />
                  </button>
                </div>
                <div className="thread-summary-text">{summary.text}</div>
              </div>
            ) : null}

            {canReview && thread.draft ? (
              <DraftCard
                draft={thread.draft}
                me={me}
                users={users}
                settings={settings}
                onDraftChange={onDraftChange}
                onNotice={onNotice}
                onJump={onJump}
              />
            ) : null}

            <div className="replies-label">
              {thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}
            </div>

            {thread.replies.map((reply, index) => {
              const previous = thread.replies[index - 1];
              const grouped =
                Boolean(previous) &&
                previous!.userId === reply.userId &&
                reply.createdAt - previous!.createdAt < 5 * 60_000 &&
                reply.kind === 'user' &&
                previous!.kind === 'user';
              return (
                <MessageItem
                  key={reply.id}
                  message={reply}
                  users={users}
                  me={me}
                  online={online}
                  grouped={grouped}
                  showThreadSummary={false}
                  onReact={onReact}
                  onEditMessage={onEditMessage}
                  onDeleteMessage={onDeleteMessage}
                  onResolveMessage={onResolveMessage}
                  isAnnouncementChannel={channel.isAnnouncements}
                  onNotice={onNotice}
                />
              );
            })}
            {!thread.replies.length ? (
              <div className="thread-empty">{t('thread.empty')}</div>
            ) : null}
          </>
        ) : (
          <div className="thread-empty">{t('thread.notFound')}</div>
        )}
      </div>

      <div className="thread-composer">
        <InlineNotices notices={threadNotices} onDismiss={onDismissNotice} />
        {thread ? (
          <Composer
            key={thread.parent.id}
            unsentKey={`${me.id}.${channel.id}.${thread.parent.id}`}
            channelId={channel.id}
            users={users}
            placeholder={t('thread.reply')}
            compact
            autoFocus
            onSubmit={onSendReply}
            canBroadcast={canBroadcast}
            onTyping={onTyping}
            onError={(message) => onNotice(message, 'warn')}
          />
        ) : null}
        {canReview && thread?.draft && !['approved', 'rejected'].includes(thread.draft.status) ? (
          <div className="thread-admin-note">{t('thread.adminNote')}</div>
        ) : null}
      </div>
    </aside>
  );
}
