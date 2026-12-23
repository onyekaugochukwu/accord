import { readUnsent, saveUnsent } from '../lib/drafts';
import { SimilarAnswers } from './SimilarAnswers';
import { useEffect, useRef, useState } from 'react';
import type { Channel, EphemeralNotice, Message, User } from '../types';
import { fmtDateLabel } from '../lib/format';
import { api } from '../lib/api';
import { Avatar } from './Avatar';
import { useI18n } from '../i18n';
import { Composer } from './Composer';
import { Icon } from './Icon';
import { InlineNotices } from './Toasts';
import { MessageItem } from './MessageItem';
import { HuddleButton } from './Huddle';
import { PairButton } from './PairPal';
import type { PairState } from '../lib/pair';
import type { HuddleState } from '../lib/huddle';

interface Props {
  channel: Channel;
  users: User[];
  me: User;
  messages: Message[];
  /** Questions asked without a name since the page loaded: the server no longer says whose they are. */
  askedAnonymously: Set<string>;
  online: Set<string>;
  loading: boolean;
  hasMore: boolean;
  typingName: string | null;
  notices: EphemeralNotice[];
  isAdmin: boolean;
  onSend: (
    body: string,
    attachments: import('../lib/files').UploadedFile[],
    anonymous?: boolean,
  ) => Promise<void>;
  onReact: (message: Message, emoji: string) => void;
  onEditMessage: (messageId: string, body: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onResolveMessage: (messageId: string, resolved: boolean) => Promise<void>;
  onOpenThread: (message: Message) => void;
  onLoadMore: () => Promise<void>;
  onOpenChannelSettings: () => void;
  onOpenChannelOptions: () => void;
  onDismissNotice: (id: string) => void;
  onTyping: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onToggleSidebar: () => void;
  onOpenPins: () => void;
  onOpenMembers: () => void;
  onOpenSchedule: () => void;
  unreadNotifications: number;
  onOpenNotifications: () => void;
  pinsVersion: number;
  canBroadcast: boolean;
  onJump: (channelId: string, messageId: string) => void;
  huddleState?: HuddleState;
  inHuddle?: boolean;
  huddleJoining?: boolean;
  onJoinHuddle?: () => void;
  pairState?: PairState;
  inPair?: boolean;
  pairJoining?: boolean;
  onOpenPair?: () => void;
}

export function ChannelView({
  huddleState,
  inHuddle = false,
  huddleJoining = false,
  onJoinHuddle,
  pairState,
  inPair = false,
  pairJoining = false,
  onOpenPair,
  channel,
  users,
  me,
  messages,
  askedAnonymously,
  online,
  loading,
  hasMore,
  typingName,
  notices,
  isAdmin,
  onSend,
  onReact,
  onEditMessage,
  onDeleteMessage,
  onResolveMessage,
  onOpenThread,
  onLoadMore,
  onOpenChannelSettings,
  onOpenChannelOptions,
  onDismissNotice,
  onTyping,
  onNotice,
  onToggleSidebar,
  onOpenPins,
  onOpenMembers,
  onOpenSchedule,
  unreadNotifications,
  onOpenNotifications,
  pinsVersion,
  canBroadcast,
  onJump,
}: Props) {
  const { t } = useI18n();
  const unsentKey = `${me.id}.${channel.id}`;
  // Kept per channel with the unsent text, so a restored question never loses its anonymity.
  const [anonymousChoice, setAnonymousChoice] = useState<{ key: string; on: boolean } | null>(null);
  const anonymous = anonymousChoice?.key === unsentKey ? anonymousChoice.on : readUnsent(unsentKey).anonymous;
  const [typed, setTyped] = useState('');
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const channelRef = useRef(channel.id);
  const lastIdRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);

  const channelNotices = notices.filter((notice) => notice.channelId === channel.id && !notice.threadId);

  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    if (channelRef.current !== channel.id) {
      channelRef.current = channel.id;
      nearBottomRef.current = true;
      requestAnimationFrame(() => {
        element.scrollTop = element.scrollHeight;
      });
    }
  }, [channel.id, messages.length]);

  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const lastId = messages[messages.length - 1]?.id ?? null;
    if (lastId !== lastIdRef.current) {
      const previous = lastIdRef.current;
      lastIdRef.current = lastId;
      if (previous && nearBottomRef.current) {
        element.scrollTop = element.scrollHeight;
      }
    }
  }, [messages]);

  function onScroll() {
    const element = listRef.current;
    if (!element) return;
    nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 220;
  }

  async function loadEarlier() {
    const element = listRef.current;
    if (!element || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const previousHeight = element.scrollHeight;
    try {
      await onLoadMore();
      requestAnimationFrame(() => {
        const target = listRef.current;
        if (target) target.scrollTop = target.scrollHeight - previousHeight;
      });
    } finally {
      loadingMoreRef.current = false;
    }
  }

  const isDm = channel.type === 'dm';
  const tutorOwner = Boolean(channel.isTutor) && channel.createdBy === me.id;
  const studentName = channel.isTutor && !tutorOwner ? users.find((user) => user.id === channel.createdBy)?.name ?? '' : '';
  const [allowance, setAllowance] = useState<{ dailyLimit: number; usedToday: number } | null>(null);
  const answersSeen = messages.filter((message) => message.metadata?.tutor).length;
  useEffect(() => {
    if (!tutorOwner) return;
    let live = true;
    void api<{ dailyLimit: number; usedToday: number }>('/tutor')
      .then((status) => live && setAllowance(status))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [tutorOwner, channel.id, answersSeen]);

  useEffect(() => {
    if (isDm) {
      setPinnedMessages([]);
      return;
    }
    let cancelled = false;
    setPinnedMessages([]);
    api<{ messages: Message[] }>(`/channels/${channel.id}/pins`)
      .then((result) => {
        if (!cancelled) setPinnedMessages(result.messages);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [channel.id, isDm, pinsVersion]);

  const other = isDm
    ? users.find((user) => channel.memberIds.includes(user.id) && user.id !== me.id)
    : null;

  return (
    <main className="main" id="main-content" tabIndex={-1}>
      <header className="chan-head">
        <button className="icon-btn mobile-menu" onClick={onToggleSidebar} title={t('nav.channels')}>
          <Icon name="list" size={18} />
        </button>
        <div className="chan-title">
          {isDm ? (
            <>
              <Avatar
                name={channel.displayName}
                avatar={channel.avatar}
                size={22}
                presence={other ? (online.has(other.id) ? 'online' : 'offline') : undefined}
              />
              <span>{channel.displayName}</span>
            </>
          ) : (
            <>
              <Icon name="hash" size={17} />
              <span>{channel.name}</span>
              {channel.isPrivate ? (
                <span className="private-badge" title={t('channel.private')}>
                  <Icon name="lock" size={11} /> {t('channel.private')}
                </span>
              ) : null}
            </>
          )}
        </div>
        {channel.isAnnouncements ? (
          <span className="ai-pill announce-pill">
            <Icon name="bell" size={13} /> {t('channel.announcements')}
          </span>
        ) : null}
        {channel.isQuestions ? (
          <span className="ai-pill" title={t(channel.aiAutoPublish ? 'channel.aiInstant' : 'channel.aiDrafts')}>
            <Icon name="spark" size={13} /> {t(channel.aiAutoPublish ? 'channel.aiInstant' : 'channel.aiDrafts')}
          </span>
        ) : null}
        <div className="topic">
          <span className="topic-text">
            {isDm ? (
              <>
                {other ? (online.has(other.id) ? t('channel.activeNow') : t('channel.offline')) : t('channel.directMessage')}
              </>
            ) : (
              <>
                {channel.topic || t('channel.noTopic')}
              </>
            )}
          </span>
          {!isDm && channel.kbScopes.length ? (
            <span className="scope-chips">
              {channel.kbScopes.map((scope) => (
                <span className="scope-chip" key={scope}>
                  KB: {scope}
                </span>
              ))}
            </span>
          ) : null}
        </div>
        <div className="head-right">
          <button
            type="button"
            className="icon-btn notif-btn"
            onClick={onOpenNotifications}
            title={t('nav.notifications')}
            aria-label={t('nav.notifications')}
          >
            <Icon name="bell" size={17} />
            {unreadNotifications > 0 ? <span className="icon-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span> : null}
          </button>
          {onJoinHuddle && !(channel.isAnnouncements && !isAdmin) && !channel.isTutor ? (
            <HuddleButton state={huddleState} inCall={inHuddle} joining={huddleJoining} onJoin={onJoinHuddle} />
          ) : null}
          {onOpenPair && !(channel.isAnnouncements && !isAdmin) && !channel.isTutor ? (
            <PairButton state={pairState} inSession={inPair} joining={pairJoining} onOpen={onOpenPair} />
          ) : null}
          {!isDm ? (
            <button className="icon-btn" onClick={onOpenPins} title={t('channel.pinned')}>
              <Icon name="pin" size={17} />
            </button>
          ) : null}
          {isAdmin && channel.isAnnouncements ? (
            <button className="icon-btn" onClick={onOpenSchedule} title={t('channel.schedule')}>
              <Icon name="clock" size={17} />
            </button>
          ) : null}
          {!isDm ? (
            <button className="members" onClick={onOpenMembers} title={t('channel.members')} aria-label={t('channel.members')}>
              <Icon name="users" size={17} /> <span className="members-count">{channel.memberCount ?? users.length}</span>
            </button>
          ) : null}
          {!isDm ? (
            <button className="icon-btn" onClick={onOpenChannelOptions} title={t('channel.options')}>
              <Icon name="more" size={17} />
            </button>
          ) : null}
          {isAdmin && !isDm ? (
            <button className="icon-btn" onClick={onOpenChannelSettings} title={t('channel.settings')}>
              <Icon name="gear" size={17} />
            </button>
          ) : null}
        </div>
      </header>

      {!isDm && pinnedMessages.length ? (
        <div className="pinned-bar">
          <span className="pinned-bar-label"><Icon name="pin" size={14} /> {t('channel.pinnedCount', { count: pinnedMessages.length })}</span>
          <div className="pinned-bar-items">
            {pinnedMessages.slice(0, 3).map((message) => (
              <button
                key={message.id}
                className="pinned-bar-item"
                onClick={() => {
                  const element = document.getElementById(`msg-${message.id}`);
                  if (!element) return;
                  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  element.classList.add('flash');
                  window.setTimeout(() => element.classList.remove('flash'), 1200);
                }}
                title={message.body}
              >
                <strong>{message.author?.name ?? t('message.anonymous')}</strong>
                <span>{message.body.replace(/\s+/g, ' ').slice(0, 90)}</span>
              </button>
            ))}
          </div>
          <button className="pinned-bar-all" onClick={onOpenPins}>{t('channel.viewAllPins')}</button>
        </div>
      ) : null}

      <div className="messages" ref={listRef} onScroll={onScroll}>
        {hasMore ? (
          <div className="load-more">
            <button className="btn btn-ghost btn-small" onClick={() => void loadEarlier()}>
              {t('channel.loadEarlier')}
            </button>
          </div>
        ) : null}

        {loading && !messages.length ? (
          <div className="messages-loading">
            <span className="spinner" /> {t('channel.loadingConversation')}
          </div>
        ) : null}

        {!loading && !messages.length ? (
          <div className="channel-intro">
            <div className="intro-mark">
              {isDm ? (
                <Avatar name={channel.displayName} avatar={channel.avatar} size={56} />
              ) : (
                <Icon name="hash" size={30} />
              )}
            </div>
            <h2>{isDm ? channel.displayName : `#${channel.name}`}</h2>
            <p>
              {channel.isTutor
                ? t('tutor.intro', { name: tutorOwner ? channel.displayName : t('tutor.theTutor') })
                : isDm
                ? t('channel.introDm')
                : channel.isQuestions
                  ? t('channel.introQuestions')
                  : t('channel.introChannel')}
            </p>
          </div>
        ) : null}

        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const showDivider =
            !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
          const grouped =
            Boolean(previous) &&
            !showDivider &&
            previous!.userId === message.userId &&
            message.createdAt - previous!.createdAt < 5 * 60_000 &&
            message.kind === 'user' &&
            previous!.kind === 'user';
          return (
            <div key={message.id}>
              {showDivider ? (
                <div className="date-divider">
                  <span className="date-pill">{fmtDateLabel(message.createdAt)}</span>
                </div>
              ) : null}
              <MessageItem
                message={message}
                users={users}
                me={me}
                online={online}
                grouped={grouped}
                onReact={onReact}
                onOpenThread={onOpenThread}
                onEditMessage={onEditMessage}
                onDeleteMessage={onDeleteMessage}
                onResolveMessage={onResolveMessage}
                isAnnouncementChannel={channel.isAnnouncements}
                showPassages={!me.canReview && (message.userId === me.id || askedAnonymously.has(message.id))}
                tutorOwner={tutorOwner}
                onNotice={onNotice}
              />
            </div>
          );
        })}
      </div>

      <div className="composer-zone">
        <InlineNotices notices={channelNotices} onDismiss={onDismissNotice} />
        {tutorOwner ? (
          <div className="tutor-note">
            <Icon name="spark" size={15} />
            <span>
              {t('tutor.privacy')}
              {allowance && allowance.dailyLimit > 0
                ? ` ${t('tutor.left', { left: Math.max(0, allowance.dailyLimit - allowance.usedToday), total: allowance.dailyLimit })}`
                : ''}
            </span>
          </div>
        ) : channel.isTutor ? (
          <div className="tutor-note staff">
            <Icon name="lock" size={15} />
            <span>{t('tutor.staffNote', { name: studentName || t('tutor.aStudent') })}</span>
          </div>
        ) : null}
        {channel.isAnnouncements && !isAdmin ? (
          <div className="announcement-readonly">
            <Icon name="bell" size={16} /> {t('channel.announcementsPosted')}
          </div>
        ) : (
          <>
            {channel.isQuestions && !isDm ? (
              <SimilarAnswers key={channel.id} channelId={channel.id} text={typed} onOpen={onJump} />
            ) : null}
            {channel.isQuestions && !isDm ? (
              <label className="anonymous-toggle">
                <input
                  type="checkbox"
                  checked={anonymous}
                  onChange={(event) => {
                    setAnonymousChoice({ key: unsentKey, on: event.target.checked });
                    saveUnsent(unsentKey, { anonymous: event.target.checked });
                  }}
                />
                Ask anonymously — your name is hidden from everyone, including reviewers
              </label>
            ) : null}
            <Composer
              key={unsentKey}
              unsentKey={unsentKey}
              onTextChange={setTyped}
              canBroadcast={canBroadcast}
              channelId={channel.id}
              users={users}
              placeholder={isDm ? t('composer.placeholderDm', { name: channel.displayName }) : t('composer.placeholder', { channel: channel.name })}
              onSubmit={(body, attachments) => onSend(body, attachments, anonymous)}
              // "Ada is typing" would give an anonymous question away.
              onTyping={anonymous ? undefined : onTyping}
              onError={(message) => onNotice(message, 'warn')}
            />
          </>
        )}
        <div className="typing-line">
          {typingName ? (
            <>
              <span className="typing-name">{typingName}</span> is typing
              <span className="dots"><i /><i /><i /></span>
            </>
          ) : null}
        </div>
      </div>
    </main>
  );
}
