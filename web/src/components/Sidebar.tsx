import { useMemo, useState } from 'react';
import type { Channel, TutorChatSummary, TutorStatus, User, WorkspaceChoice, WorkspaceInfo } from '../types';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { useI18n } from '../i18n';
import type { HuddleState } from '../lib/huddle';

interface Props {
  workspace: WorkspaceInfo;
  me: User;
  channels: Channel[];
  users: User[];
  activeChannelId: string | null;
  online: Set<string>;
  isAdmin: boolean;
  canReview: boolean;
  triageCount: number;
  mobileOpen: boolean;
  onSelectChannel: (id: string) => void;
  onNewChannel: () => void;
  onNewDm: () => void;
  onOpenSettings: () => void;
  onOpenKb: () => void;
  onOpenTriage: () => void;
  onLogout: () => void;
  canInstall: boolean;
  onInstall: () => void;
  unreadNotifications: number;
  onOpenNotifications: () => void;
  onOpenAnswers: () => void;
  onOpenEvents: () => void;
  onGlobalSearch: (query: string) => void;
  workspaces: WorkspaceChoice[];
  onSwitchWorkspace: (workspaceId: string) => void;
  onNewWorkspace: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebarCollapse: () => void;
  onOpenWorkspaceSettings: () => void;
  onOpenAppearance: () => void;
  onBrowseChannels: () => void;
  showStudy: boolean;
  studying: boolean;
  onOpenStudy: () => void;
  tutor: TutorStatus | null;
  huddles?: Record<string, HuddleState>;
  onOpenTutor: () => void;
  tutorChats: TutorChatSummary[];
  onOpenTutorChat: (id: string) => void;
}

export function Sidebar({
  workspace,
  me,
  channels,
  users,
  activeChannelId,
  online,
  isAdmin,
  canReview,
  triageCount,
  mobileOpen,
  onSelectChannel,
  onNewChannel,
  onNewDm,
  onOpenSettings,
  onOpenKb,
  onOpenTriage,
  onLogout,
  canInstall,
  onInstall,
  unreadNotifications,
  onOpenNotifications,
  onOpenAnswers,
  onOpenEvents,
  onGlobalSearch,
  workspaces,
  onSwitchWorkspace,
  onNewWorkspace,
  sidebarCollapsed,
  onToggleSidebarCollapse,
  onOpenWorkspaceSettings,
  onOpenAppearance,
  onBrowseChannels,
  showStudy,
  studying,
  onOpenStudy,
  tutor,
  huddles = {},
  onOpenTutor,
  tutorChats,
  onOpenTutorChat,
}: Props) {
  const { t } = useI18n();
  const [filter, setFilter] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const filtered = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return channels;
    return channels.filter((channel) =>
      (channel.type === 'dm' ? channel.displayName : channel.name).toLowerCase().includes(term),
    );
  }, [channels, filter]);

  const channelChannels = filtered.filter((channel) => channel.type === 'channel');
  const starredChannels = channelChannels.filter((channel) => channel.starred);
  const publicChannels = channelChannels.filter((channel) => !channel.starred);
  const dms = filtered.filter((channel) => channel.type === 'dm' && !channel.isTutor);
  const myTutorChat = channels.find((channel) => channel.isTutor && channel.createdBy === me.id) ?? null;
  const [allTutorChats, setAllTutorChats] = useState(false);
  const shownTutorChats = allTutorChats ? tutorChats : tutorChats.slice(0, 6);

  const dmPresence = (channel: Channel): 'online' | 'offline' => {
    const other = channel.memberIds.find((id) => id !== me.id);
    return other && online.has(other) ? 'online' : 'offline';
  };

  return (
    <>
      <nav className="rail" aria-label={t('nav.workspaces')}>
        <div className="rail-workspaces">
          {workspaces.map((entry, index) => (
            <button
              key={entry.id}
              className={`ws ${index % 3 === 0 ? 'logo' : index % 3 === 1 ? 'green' : 'blue'} ${entry.current ? 'active' : ''}`}
              title={`${entry.name}${entry.current ? ` ${t('nav.currentWorkspace')}` : ''}`}
              onClick={() => {
                if (!entry.current) onSwitchWorkspace(entry.id);
              }}
            >
              {entry.name.slice(0, 1).toUpperCase()}
            </button>
          ))}
          {isAdmin ? (
            <button className="ws add" title={t('nav.createWorkspace')} onClick={onNewWorkspace}>
              <Icon name="plus" size={16} />
            </button>
          ) : null}
        </div>
        {sidebarCollapsed ? (
          <button className="rail-btn rail-expand" onClick={onToggleSidebarCollapse} title={t('nav.expandSidebar')}>
            <Icon name="list" />
          </button>
        ) : null}
        <button className="rail-btn rail-notif" onClick={onOpenNotifications} title={t('nav.notifications')}>
          <Icon name="bell" />
          {unreadNotifications > 0 ? <span className="rail-dot" /> : null}
        </button>
        {canReview ? (
          <>
            <button className="rail-btn" onClick={onOpenKb} title={t('nav.kb')}>
              <Icon name="book" />
            </button>
            <button className="rail-btn" onClick={onOpenTriage} title={t('nav.triage')}>
              <Icon name="inbox" />
              {triageCount > 0 ? <span className="rail-dot" /> : null}
            </button>
          </>
        ) : null}
        <div className="spacer" />
        <button
          type="button"
          className="rail-bottom"
          onClick={onOpenWorkspaceSettings}
          title={t('nav.workspaceSettings')}
          aria-label={t('nav.workspaceSettings')}
        >
          <Icon name="lock" size={16} />
        </button>
      </nav>

      <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''} ${sidebarCollapsed ? 'desktop-collapsed' : ''}`}>
        <div className="side-head">
          <button className="side-head-name" onClick={onOpenWorkspaceSettings} title={t('nav.workspaceSettings')}>
            <span className="name">{workspace.name}</span>
            <Icon name="chevron" size={16} className="chev" />
          </button>
          <button className="head-btn collapse-btn" onClick={onToggleSidebarCollapse} title={t('nav.collapseSidebar')}>
            <Icon name="list" size={16} />
          </button>
          <button className="head-btn new-msg" onClick={onNewDm} title={t('nav.newMessage')}>
            <Icon name="compose" size={17} />
          </button>
        </div>

        <label className="side-search">
          <Icon name="search" size={15} />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t('nav.searchPlaceholder')}
            aria-label={t('nav.filterAria')}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onGlobalSearch(filter);
              }
            }}
          />
        </label>

        <div className="side-scroll">
          {showStudy ? (
            <button className={`snav side-study ${studying ? 'active' : ''}`} onClick={onOpenStudy} aria-current={studying ? 'page' : undefined}>
              <Icon name="clock" size={17} /> {t('nav.study')}
            </button>
          ) : null}
          {tutor?.enabled ? (
            <button
              className={`snav side-tutor ${myTutorChat && myTutorChat.id === activeChannelId ? 'active' : ''}`}
              onClick={onOpenTutor}
              title={t('tutor.open', { name: tutor.name })}
            >
              <Avatar name={tutor.name} avatar={tutor.avatar} size={18} />
              <span className="label">{tutor.name}</span>
              <span className="side-tag">{t('tutor.tag')}</span>
              {myTutorChat?.unread && myTutorChat.id !== activeChannelId ? <span className="badge">{myTutorChat.unread}</span> : null}
            </button>
          ) : null}
          <button className="snav" onClick={onOpenNotifications}>
            <Icon name="bell" size={17} /> {t('nav.notifications')}
            {unreadNotifications > 0 ? (
              <span className="badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>
            ) : null}
          </button>
          <button className="snav" onClick={onOpenAnswers}>
            <Icon name="book" size={17} /> {t('nav.answers')}
          </button>
          <button className="snav" onClick={onOpenEvents}>
            <Icon name="calendar" size={17} /> {t('nav.events')}
          </button>

          {canReview ? (
            <div className="admin-shortcuts">
              <button className="snav" onClick={onOpenTriage}>
                <Icon name="inbox" size={17} /> {t('nav.triage')}
                {triageCount > 0 ? <span className="badge">{triageCount}</span> : null}
              </button>
              <button className="snav" onClick={onOpenKb}>
                <Icon name="book" size={17} /> {t('nav.kb')}
              </button>
            </div>
          ) : null}

          {starredChannels.length ? (
            <div className="sgroup">
              <div className="sgroup-head">
                <Icon name="star" size={14} /> {t('nav.starred')}
              </div>
              {starredChannels.map((channel) => (
                <button
                  key={channel.id}
                  className={`ch ${channel.id === activeChannelId ? 'active' : ''} ${channel.unread && channel.id !== activeChannelId ? 'unread' : ''}`}
                  onClick={() => onSelectChannel(channel.id)}
                  title={`#${channel.name}`}
                >
                  <Icon name="hash" size={16} />
                  <span className="label">{channel.name}</span>
                  {channel.isPrivate ? <Icon name="lock" size={11} /> : null}
                  {channel.unread && channel.id !== activeChannelId ? (
                    <span className="badge">{channel.unread > 99 ? '99+' : channel.unread}</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}

          <div className="sgroup">
            <div className="sgroup-head">
              <Icon name="chevron" size={14} /> {t('nav.channels')}
              <button className="plus" onClick={onNewChannel} title={t('nav.newChannel')}>
                <Icon name="plus" size={16} />
              </button>
            </div>
            {publicChannels.map((channel) => (
              <button
                key={channel.id}
                className={`ch ${channel.id === activeChannelId ? 'active' : ''} ${channel.unread && channel.id !== activeChannelId ? 'unread' : ''}`}
                onClick={() => onSelectChannel(channel.id)}
                title={`#${channel.name}`}
              >
                <Icon name="hash" size={16} />
                <span className="label">{channel.name}</span>
                {channel.isPrivate ? <Icon name="lock" size={11} /> : null}
                {channel.unread && channel.id !== activeChannelId ? (
                  <span className="badge">{channel.unread > 99 ? '99+' : channel.unread}</span>
                ) : null}
                {huddles[channel.id] ? (
                  <span className="side-huddle" title={t('huddle.liveCount', { count: huddles[channel.id]!.people.length })}>
                    <Icon name="headphones" size={13} /> {huddles[channel.id]!.people.length}
                  </span>
                ) : null}
                {channel.isQuestions ? <span className="side-ai" title={t('nav.aiQuestionChannel')}>AI</span> : null}
              </button>
            ))}
            {!channelChannels.length ? <div className="side-empty">{t('nav.noChannels')}</div> : null}
            <button className="snav side-browse" onClick={onBrowseChannels}>
              <Icon name="search" size={15} /> {t('nav.browseChannels')}
            </button>
          </div>

          <div className="sgroup">
            <div className="sgroup-head">
              <Icon name="chevron" size={14} /> {t('nav.directMessages')}
              <button className="plus" onClick={onNewDm} title={t('nav.newDm')}>
                <Icon name="plus" size={16} />
              </button>
            </div>
            {dms.map((channel) => (
              <button
                key={channel.id}
                className={`ch ${channel.id === activeChannelId ? 'active' : ''} ${channel.unread && channel.id !== activeChannelId ? 'unread' : ''}`}
                onClick={() => onSelectChannel(channel.id)}
                title={channel.displayName}
              >
                <Avatar
                  name={channel.displayName}
                  avatar={channel.avatar}
                  size={20}
                  className="dm-avatar"
                  presence={dmPresence(channel)}
                />
                <span className="label">{channel.displayName}</span>
                {huddles[channel.id] ? (
                  <span className="side-huddle" title={t('huddle.liveCount', { count: huddles[channel.id]!.people.length })}>
                    <Icon name="headphones" size={13} />
                  </span>
                ) : null}
                {channel.unread && channel.id !== activeChannelId ? (
                  <span className="badge">{channel.unread > 99 ? '99+' : channel.unread}</span>
                ) : null}
              </button>
            ))}
            {!dms.length ? <div className="side-empty">{t('nav.noConversations')}</div> : null}
          </div>

          {canReview && tutorChats.length ? (
            <div className="sgroup">
              <div className="sgroup-head">
                <Icon name="chevron" size={14} /> {t('tutor.chats')}
              </div>
              {shownTutorChats.map((chat) => (
                <button
                  key={chat.id}
                  className={`ch ${chat.id === activeChannelId ? 'active' : ''}`}
                  onClick={() => onOpenTutorChat(chat.id)}
                  title={t('tutor.chatWith', { name: chat.studentName })}
                >
                  <Avatar name={chat.studentName} avatar={chat.avatar} size={20} className="dm-avatar" />
                  <span className="label">{chat.studentName}</span>
                  {chat.waiting ? <span className="badge" title={t('tutor.waiting')}>{chat.waiting}</span> : null}
                </button>
              ))}
              {tutorChats.length > 6 ? (
                <button className="side-more" onClick={() => setAllTutorChats((value) => !value)}>
                  {allTutorChats ? t('tutor.fewer') : t('tutor.all', { count: tutorChats.length })}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="sgroup">
            <div className="sgroup-head">
              <Icon name="chevron" size={14} /> {t('nav.members')}
            </div>
            {users
              .filter(
                (user) =>
                  user.role !== 'bot' &&
                  (!filter || `${user.name} @${user.username}`.toLowerCase().includes(filter.toLowerCase())),
              )
              .slice(0, filter ? 20 : 8)
              .map((user) => (
                <div className="ch member" key={user.id}>
                  <Avatar
                    name={user.name}
                    avatar={user.avatar}
                    size={20}
                    className="dm-avatar"
                    presence={online.has(user.id) ? 'online' : 'offline'}
                  />
                  <span className="label">
                    {user.name} <span className="handle">@{user.username}</span>
                  </span>
                  {user.role === 'admin' ? <span className="side-role">{t('create.admin')}</span> : null}
                </div>
              ))}
          </div>
        </div>

        <div className="side-user">
          <button className="side-user-main" onClick={() => setMenuOpen((open) => !open)}>
            <Avatar
              name={me.name}
              avatar={me.avatar}
              size={32}
              presence={online.has(me.id) ? 'online' : 'offline'}
            />
            <span className="side-user-meta">
              <span className="side-user-name">{me.name}</span>
              <span className="side-user-role">
                {isAdmin ? 'Workspace admin' : canReview ? 'Moderator' : 'Member'}
              </span>
            </span>
            <Icon name="more" size={16} />
          </button>
          {menuOpen ? (
            <div className="user-menu">
              {canInstall ? (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onInstall();
                  }}
                >
                  <Icon name="download" size={16} /> Install app
                </button>
              ) : null}
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAppearance();
                }}
              >
                <Icon name="spark" size={16} /> {t('settings.appearance')}
              </button>
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSettings();
                }}
              >
                <Icon name="gear" size={16} /> Profile &amp; settings
              </button>
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
              >
                <Icon name="logout" size={16} /> Sign out
              </button>
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
