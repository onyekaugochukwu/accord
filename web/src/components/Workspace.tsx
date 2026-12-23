import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Bootstrap,
  Channel,
  Draft,
  EphemeralNotice,
  Message,
  ProvidersMap,
  ThreadPayload,
  TutorChatSummary,
  TutorStatus,
  User,
  WorkspaceSettings,
} from '../types';
import { api, errorMessage } from '../lib/api';
import { HuddlePanel, useHuddles } from './Huddle';
import { PairPanel, usePairPal } from './PairPal';
import { connectSocket, disconnectSocket, socket } from '../lib/socket';
import type { UploadedFile } from '../lib/files';
import { Sidebar } from './Sidebar';
import { useI18n } from '../i18n';
import { ChannelView } from './ChannelView';
import { ThreadPanel } from './ThreadPanel';
import { SettingsModal, type SettingsTab } from './SettingsModal';
import { KbModal } from './KbModal';
import { TriageModal } from './TriageModal';
import { NewChannelModal, NewDmModal, ChannelSettingsModal } from './CreateModals';
import { ChannelOptionsModal } from './ChannelOptionsModal';
import { BrowseChannelsModal } from './BrowseChannelsModal';
import { Toasts } from './Toasts';
import { SearchModal } from './SearchModal';
import { AnswerLibraryModal } from './AnswerLibraryModal';
import { NotificationsModal } from './NotificationsModal';
import { PinsModal } from './PinsModal';
import { MembersModal } from './MembersModal';
import { InstallCard, InstallGuide } from './InstallPrompt';
import { shouldShowCard, useInstall } from '../lib/install';
import { ScheduleAnnouncementModal } from './ScheduleAnnouncementModal';
import { EventsModal } from './EventsModal';
import { forgetUnsent, readUnsent, saveUnsent } from '../lib/drafts';
import { markWelcomed, shouldWelcome, WelcomeModal } from './WelcomeModal';

// Study brings its own styles and the math fonts, so they load only for people who open it.
const StudyView = lazy(() => import('./study/StudyView'));

const DEFAULT_SETTINGS: WorkspaceSettings = {
  attribution: 'admin',
  maxQuestionChars: 1500,
  rateLimitCount: 5,
  rateLimitWindowMinutes: 15,
  dailyTokenBudget: 200000,
  dedupeEnabled: true,
  dedupeThreshold: 0.92,
  dedupeDays: 7,
  claimTimeoutMinutes: 20,
  aiPaused: false,
  systemPromptExtra: '',
  inviteExpiresAt: null,
  allowedEmailDomains: [],
  redactPii: false,
  messageRetentionDays: 0,
  backupEnabled: true,
  backupIntervalHours: 24,
  backupRetention: 7,
  requireEmailVerification: false,
  promptTemplate: '',
  promptVersion: 1,
  theme: 'system',
  broadcastMentionPermission: 'admins',
  draftWithoutTag: true,
  instantPassages: true,
  reviewReminderHours: 4,
};


type ModalState =
  | null
  | { type: 'settings'; tab?: SettingsTab }
  | { type: 'search' }
  | { type: 'answers' }
  | { type: 'notifications' }
  | { type: 'pins' }
  | { type: 'members' }
  | { type: 'schedule' }
  | { type: 'events' }
  | { type: 'kb' }
  | { type: 'triage' }
  | { type: 'new-channel' }
  | { type: 'new-dm' }
  | { type: 'channel-settings' }
  | { type: 'channel-options' }
  | { type: 'browse' }
  | { type: 'welcome' }
  | { type: 'install' };

/** Where to land without a link to somewhere else. */
function homeChannel(channels: Channel[]): string | null {
  return (channels.find((channel) => channel.type === 'channel' && channel.name === 'general') ?? channels[0])?.id ?? null;
}

function dedupeAppend(current: Message[], message: Message): Message[] {
  if (current.some((item) => item.id === message.id)) return current;
  return [...current, message];
}

function updateMessageInList(current: Message[], messageId: string, updater: (message: Message) => Message): Message[] {
  return current.map((message) => (message.id === messageId ? updater(message) : message));
}

function applyReaction(
  message: Message,
  event: { emoji: string; count: number; userId: string; active: boolean },
  meId: string,
): Message {
  const reactions = [...message.reactions];
  const index = reactions.findIndex((reaction) => reaction.emoji === event.emoji);
  let entry = index >= 0 ? { ...reactions[index]! } : { emoji: event.emoji, count: 0, me: false };
  entry.count = event.count;
  if (event.userId === meId) entry.me = event.active;
  if (index >= 0) {
    if (entry.count <= 0) reactions.splice(index, 1);
    else reactions[index] = entry;
  } else if (entry.count > 0) {
    reactions.push(entry);
  }
  return { ...message, reactions };
}

export function Workspace({
  boot,
  onBootChange,
  onSignedOut,
}: {
  boot: Bootstrap;
  onBootChange: (boot: Bootstrap) => void;
  onSignedOut: () => void;
}) {
  const me = boot.user!;
  const workspace = boot.workspace!;
  const isAdmin = boot.isAdmin ?? me.role === 'admin';
  const canReview = isAdmin || Boolean(boot.isReviewer) || Boolean(me.canReview);
  const canBroadcast = boot.canBroadcast ?? isAdmin;

  const initial = useMemo(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return { channel: params.get('c'), thread: params.get('t'), study: params.has('study') };
  }, []);

  const [channels, setChannels] = useState<Channel[]>(boot.channels ?? []);
  const [users, setUsers] = useState<User[]>(boot.users ?? []);
  const [online, setOnline] = useState<Set<string>>(new Set(boot.onlineUserIds ?? []));
  const [meState, setMeState] = useState<User>(me);
  const [settings, setSettings] = useState<WorkspaceSettings>({
    ...DEFAULT_SETTINGS,
    ...(workspace.settings ?? {}),
  });
  const [providers, setProviders] = useState<ProvidersMap | null>(null);

  const [activeChannelId, setActiveChannelId] = useState<string | null>(() => {
    const ids = new Set((boot.channels ?? []).map((channel) => channel.id));
    return initial.channel && ids.has(initial.channel) ? initial.channel : homeChannel(boot.channels ?? []);
  });
  const [threadId, setThreadId] = useState<string | null>(initial.thread);
  // On a phone, students start with their next lesson instead of unread messages.
  const [studying, setStudying] = useState(
    () => initial.study || (Boolean(boot.studyAvailable) && !canReview && !initial.channel && window.innerWidth <= 700),
  );
  const [reading, setReading] = useState(false);

  const [messages, setMessages] = useState<Message[]>([]);
  const [askedAnonymously, setAskedAnonymously] = useState<Set<string>>(new Set());
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [thread, setThread] = useState<ThreadPayload | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [typingByChannel, setTypingByChannel] = useState<Record<string, string>>({});
  const [toasts, setToasts] = useState<EphemeralNotice[]>([]);
  const [notices, setNotices] = useState<EphemeralNotice[]>([]);
  const [triageCount, setTriageCount] = useState(0);
  const [modal, setModal] = useState<ModalState>(() => (!isAdmin && shouldWelcome(me) ? { type: 'welcome' } : null));
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const install = useInstall();
  const [installCard, setInstallCard] = useState(false);
  const [notifications, setNotifications] = useState<import('../types').AppNotification[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const { t } = useI18n();
  const [searchSeed, setSearchSeed] = useState('');
  const [workspaces, setWorkspaces] = useState<import('../types').WorkspaceChoice[]>(boot.workspaces ?? []);
  const [pinsVersion, setPinsVersion] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('accord.sidebar') === 'collapsed';
    } catch {
      return false;
    }
  });
  const [connectionLost, setConnectionLost] = useState(false);

  const activeChannel = channels.find((channel) => channel.id === activeChannelId) ?? null;
  const activeChannelRef = useRef<string | null>(activeChannelId);
  const threadParentRef = useRef<string | null>(null);
  const meRef = useRef(meState);
  const toastTimers = useRef(new Map<string, number>());
  const noticeTimers = useRef(new Map<string, number>());
  const typingTimers = useRef(new Map<string, number>());
  const lastTypingSent = useRef(new Map<string, number>());
  const triageTimer = useRef<number | null>(null);

  useEffect(() => {
    // A channel hidden behind Study is not being read, so its messages must stay unread.
    activeChannelRef.current = studying ? null : activeChannelId;
  }, [activeChannelId, studying]);
  useEffect(() => {
    threadParentRef.current = thread?.parent.id ?? threadId;
  }, [thread, threadId]);
  useEffect(() => {
    meRef.current = meState;
  }, [meState]);

  const pushNotice = useCallback(
    (notice: EphemeralNotice, options: { toast?: boolean } = {}) => {
      const item = { ...notice, id: notice.id || crypto.randomUUID(), createdAt: Date.now() };
      const isScopedOut = (entry: EphemeralNotice) =>
        notice.threadId
          ? entry.threadId === notice.threadId
          : Boolean(notice.channelId) && !entry.threadId && entry.channelId === notice.channelId;

      setToasts((current) => {
        const removed = current.filter(isScopedOut);
        for (const entry of removed) {
          const timer = toastTimers.current.get(entry.id);
          if (timer) window.clearTimeout(timer);
          toastTimers.current.delete(entry.id);
        }
        const kept = current.filter((entry) => !isScopedOut(entry));
        if (options.toast === false) return kept;
        const next = [...kept.slice(-2), item];
        const toastTimer = window.setTimeout(() => {
          setToasts((entries) => entries.filter((entry) => entry.id !== item.id));
          toastTimers.current.delete(item.id);
        }, 6500);
        toastTimers.current.set(item.id, toastTimer);
        return next;
      });

      setNotices((current) => {
        const removed = current.filter(isScopedOut);
        for (const entry of removed) {
          const timer = noticeTimers.current.get(entry.id);
          if (timer) window.clearTimeout(timer);
          noticeTimers.current.delete(entry.id);
        }
        const next = [...current.filter((entry) => !isScopedOut(entry)).slice(-4), item];
        const noticeTimer = window.setTimeout(() => {
          setNotices((entries) => entries.filter((entry) => entry.id !== item.id));
          noticeTimers.current.delete(item.id);
        }, 90_000);
        noticeTimers.current.set(item.id, noticeTimer);
        return next;
      });
    },
    [],
  );

  const showToast = useCallback(
    (text: string, kind: 'info' | 'warn' | 'success' = 'info') => pushNotice({ id: '', text, kind }),
    [pushNotice],
  );

  const dismissNotice = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    setNotices((current) => current.filter((notice) => notice.id !== id));
    const toastTimer = toastTimers.current.get(id);
    if (toastTimer) window.clearTimeout(toastTimer);
    const noticeTimer = noticeTimers.current.get(id);
    if (noticeTimer) window.clearTimeout(noticeTimer);
    toastTimers.current.delete(id);
    noticeTimers.current.delete(id);
  }, []);

  const markRead = useCallback((channelId: string) => {
    setChannels((current) =>
      current.map((channel) => (channel.id === channelId ? { ...channel, unread: 0 } : channel)),
    );
    void api(`/channels/${channelId}/read`, { method: 'POST' }).catch(() => undefined);
  }, []);

  const refreshChannels = useCallback(async () => {
    try {
      const result = await api<{ channels: Channel[] }>('/channels');
      let merged = result.channels;
      // Staff read tutor chats they are not members of; keep any already open.
      setChannels((previous) => {
        merged = [...result.channels, ...previous.filter((c) => c.isTutor && !result.channels.some((r) => r.id === c.id))];
        return merged;
      });
      setActiveChannelId((current) => {
        if (current && merged.some((channel) => channel.id === current)) return current;
        return homeChannel(result.channels);
      });
    } catch {
    }
  }, []);

  const refreshUsers = useCallback(async () => {
    try {
      const result = await api<{ users: User[] }>('/users');
      setUsers(result.users);
    } catch {
    }
  }, []);

  const refreshTriage = useCallback(async () => {
    if (!canReview) return;
    try {
      // Questions the AI failed on are waiting for staff too.
      const [active, failed] = await Promise.all([
        api<{ drafts: Draft[] }>('/admin/drafts?status=active'),
        api<{ drafts: Draft[] }>('/admin/drafts?status=failed'),
      ]);
      setTriageCount(active.drafts.length + failed.drafts.length);
    } catch {
    }
  }, [canReview]);

  const huddle = useHuddles(meState, showToast);
  const pair = usePairPal(meState, showToast);

  // The AI tutor: the student's own chat, and for staff the list of students' chats.
  const [tutor, setTutor] = useState<TutorStatus | null>(null);
  const [tutorChats, setTutorChats] = useState<TutorChatSummary[]>([]);
  const refreshTutor = useCallback(async () => {
    try {
      setTutor(await api<TutorStatus>('/tutor'));
      if (canReview) setTutorChats((await api<{ chats: TutorChatSummary[] }>('/tutor/chats')).chats);
    } catch {
    }
  }, [canReview]);
  useEffect(() => {
    void refreshTutor();
  }, [refreshTutor]);

  const addChannel = useCallback((channel: Channel) => {
    setChannels((current) => (current.some((c) => c.id === channel.id) ? current : [...current, channel]));
  }, []);

  // A link or the review queue can point staff at a student's tutor chat they haven't opened yet.
  const missingChannelId = activeChannelId && !channels.some((c) => c.id === activeChannelId) ? activeChannelId : null;
  useEffect(() => {
    if (!missingChannelId || !canReview) return;
    let live = true;
    void api<{ channel: Channel }>(`/tutor/chats/${missingChannelId}`)
      .then((result) => live && addChannel(result.channel))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [missingChannelId, canReview, addChannel]);

  async function openTutorChat(id: string) {
    try {
      addChannel((await api<{ channel: Channel }>(`/tutor/chats/${id}`)).channel);
      setMobileSidebarOpen(false);
      selectChannel(id);
    } catch (err) {
      pushNotice({ id: crypto.randomUUID(), text: errorMessage(err), kind: 'warn', createdAt: Date.now() });
    }
  }

  async function openTutor() {
    try {
      const result = await api<{ channel: Channel; status: TutorStatus }>('/tutor/open', { method: 'POST' });
      addChannel(result.channel);
      setTutor(result.status);
      setMobileSidebarOpen(false);
      selectChannel(result.channel.id);
    } catch (err) {
      pushNotice({ id: crypto.randomUUID(), text: errorMessage(err), kind: 'warn', createdAt: Date.now() });
    }
  }

  const refreshNotifications = useCallback(async () => {
    try {
      const result = await api<{ notifications: import('../types').AppNotification[]; unreadCount: number }>(
        '/notifications',
      );
      setNotifications(result.notifications);
      setUnreadNotifications(result.unreadCount);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (boot.workspaces) setWorkspaces(boot.workspaces);
  }, [boot.workspaces]);

  useEffect(() => {
    try {
      localStorage.setItem('accord.sidebar', sidebarCollapsed ? 'collapsed' : 'expanded');
    } catch {
      // Ignore storage failures.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    void refreshNotifications();
  }, [refreshNotifications]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchSeed('');
        setModal({ type: 'search' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The install guide can be opened from anywhere (notification settings, the welcome screen).
  useEffect(() => {
    const open = () => { setInstallCard(false); setModal({ type: 'install' }); };
    window.addEventListener('accord:install-guide', open);
    return () => window.removeEventListener('accord:install-guide', open);
  }, []);
  // On phones, offer the install once, a little after sign-in, when nothing else is open.
  useEffect(() => {
    if (modal || !shouldShowCard(install.way)) return;
    const timer = setTimeout(() => setInstallCard(true), 8000);
    return () => clearTimeout(timer);
  }, [modal, install.way]);

  const refreshProviders = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setProviders(await api<ProvidersMap>('/admin/providers'));
    } catch {
    }
  }, [canReview]);

  useEffect(() => {
    if (isAdmin) void refreshProviders();
    if (canReview) void refreshTriage();
  }, [isAdmin, canReview, refreshProviders, refreshTriage]);

  useEffect(() => {
    connectSocket();

    const onMessageNew = (message: Message) => {
      const activeId = activeChannelRef.current;
      // Whoever just posted has stopped typing.
      if (message.author?.name) {
        setTypingByChannel((current) => {
          if (current[message.channelId] !== message.author!.name) return current;
          const next = { ...current };
          delete next[message.channelId];
          return next;
        });
      }
      if (message.threadParentId) {
        setMessages((current) =>
          updateMessageInList(current, message.threadParentId!, (parent) => ({
            ...parent,
            replyCount: parent.replyCount + 1,
            lastReplyAt: message.createdAt,
          })),
        );
        setThread((current) => {
          if (!current || current.parent.id !== message.threadParentId) return current;
          return {
            ...current,
            parent: { ...current.parent, replyCount: current.parent.replyCount + 1, lastReplyAt: message.createdAt },
            replies: dedupeAppend(current.replies, message),
          };
        });
        if (activeId !== message.channelId) {
          setChannels((current) =>
            current.map((channel) =>
              channel.id === message.channelId ? { ...channel, unread: channel.unread + 1 } : channel,
            ),
          );
        }
        return;
      }

      if (message.channelId === activeId) {
        setMessages((current) => dedupeAppend(current, message));
        markRead(message.channelId);
      } else {
        setChannels((current) =>
          current.map((channel) =>
            channel.id === message.channelId
              ? { ...channel, unread: channel.unread + (message.userId === meRef.current.id ? 0 : 1) }
              : channel,
          ),
        );
      }
    };

    const onMessageUpdate = (message: Message) => {
      setMessages((current) =>
        updateMessageInList(current, message.id, (existing) => ({ ...message, reactions: existing.reactions })),
      );
      setThread((current) =>
        current
          ? {
              ...current,
              parent:
                current.parent.id === message.id
                  ? { ...message, reactions: current.parent.reactions }
                  : current.parent,
              replies: current.replies.map((reply) =>
                reply.id === message.id ? { ...message, reactions: reply.reactions } : reply,
              ),
            }
          : current,
      );
    };

    const onMessageDeleted = (payload: { messageId: string; channelId: string }) => {
      setMessages((current) => {
        const removed = current.find((message) => message.id === payload.messageId);
        if (!removed) return current;
        return current.filter((message) => message.id !== payload.messageId);
      });
      setThread((current) => {
        if (!current) return current;
        const isReply = current.replies.some((reply) => reply.id === payload.messageId);
        return {
          ...current,
          replies: current.replies.filter((reply) => reply.id !== payload.messageId),
          parent: isReply
            ? { ...current.parent, replyCount: Math.max(0, current.parent.replyCount - 1) }
            : current.parent,
        };
      });
    };

    const onReaction = (event: {
      messageId: string;
      emoji: string;
      count: number;
      userId: string;
      active: boolean;
    }) => {
      setMessages((current) =>
        updateMessageInList(current, event.messageId, (message) => applyReaction(message, event, meRef.current.id)),
      );
      setThread((current) =>
        current
          ? {
              ...current,
              parent: applyReaction(current.parent, event, meRef.current.id),
              replies: current.replies.map((reply) =>
                reply.id === event.messageId ? applyReaction(reply, event, meRef.current.id) : reply,
              ),
            }
          : current,
      );
    };

    const onTyping = (payload: { channelId: string; name: string }) => {
      setTypingByChannel((current) => ({ ...current, [payload.channelId]: payload.name }));
      const existing = typingTimers.current.get(payload.channelId);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        setTypingByChannel((current) => {
          const next = { ...current };
          delete next[payload.channelId];
          return next;
        });
      }, 4500);
      typingTimers.current.set(payload.channelId, timer);
    };

    const onPresence = (payload: { userId: string; online: boolean }) => {
      setOnline((current) => {
        const next = new Set(current);
        if (payload.online) next.add(payload.userId);
        else next.delete(payload.userId);
        return next;
      });
    };

    const onPresenceInit = (payload: { userIds: string[] }) => {
      setOnline(new Set(payload.userIds));
    };

    const onNotice = (notice: EphemeralNotice) => {
      const visibleInline =
        (notice.threadId && threadParentRef.current === notice.threadId) ||
        (!notice.threadId && notice.channelId && activeChannelRef.current === notice.channelId);
      pushNotice(notice, { toast: !visibleInline });
    };

    const onDraftUpdate = (draft: Draft) => {
      if (!canReview) return;
      setThread((current) =>
        current && current.parent.id === draft.questionMessageId ? { ...current, draft } : current,
      );
      if (triageTimer.current) window.clearTimeout(triageTimer.current);
      triageTimer.current = window.setTimeout(() => {
        void refreshTriage();
        void refreshTutor();
      }, 400);
    };

    const onChannelCreated = () => {
      void refreshChannels();
    };

    const onChannelsUpdate = () => {
      void refreshChannels();
    };

    const onChannelUpdated = (payload: {
      id: string;
      topic: string;
      isQuestions: boolean;
      aiAutoPublish?: boolean;
      kbScopes: string[];
    }) => {
      setChannels((current) =>
        current.map((channel) =>
          channel.id === payload.id
            ? {
                ...channel,
                topic: payload.topic,
                isQuestions: payload.isQuestions,
                aiAutoPublish: payload.aiAutoPublish ?? channel.aiAutoPublish,
                kbScopes: payload.kbScopes,
              }
            : channel,
        ),
      );
    };

    const onMembersUpdate = () => {
      void refreshChannels();
      void refreshUsers();
    };

    const onSettingsUpdate = (payload: { settings: WorkspaceSettings; autoPaused?: boolean }) => {
      setSettings(payload.settings);
      if (payload.autoPaused) {
        showToast('AI assistant auto-paused: daily token budget reached.', 'warn');
      }
    };

    const onAnswered = () => {
      const parentId = threadParentRef.current;
      const channelId = activeChannelRef.current;
      if (parentId && channelId) {
        void api<ThreadPayload>(`/channels/${channelId}/thread/${parentId}`)
          .then((payload) => setThread(payload))
          .catch(() => undefined);
      }
    };

    const onNotification = (notification: import('../types').AppNotification) => {
      setNotifications((current) => [notification, ...current].slice(0, 60));
      setUnreadNotifications((current) => current + 1);
    };

    const onQuestionUpdate = (payload: {
      messageId: string;
      questionState: 'open' | 'answered' | 'resolved';
      questionResolvedAt: number | null;
    }) => {
      setMessages((current) =>
        updateMessageInList(current, payload.messageId, (message) => ({
          ...message,
          questionState: payload.questionState,
          questionResolvedAt: payload.questionResolvedAt,
        })),
      );
      setThread((current) =>
        current && current.parent.id === payload.messageId
          ? {
              ...current,
              parent: {
                ...current.parent,
                questionState: payload.questionState,
                questionResolvedAt: payload.questionResolvedAt,
              },
            }
          : current,
      );
    };

    const onQuestionStage = ({ messageId, stage }: { messageId: string; stage: Message['questionStage'] }) => {
      const apply = (message: Message) => ({ ...message, questionStage: stage });
      setMessages((current) => updateMessageInList(current, messageId, apply));
      setThread((current) =>
        current?.parent.id === messageId ? { ...current, parent: apply(current.parent) } : current,
      );
    };

    const onFeedbackUpdate = (payload: {
      messageId: string;
      helpful: number;
      notHelpful: number;
    }) => {
      setMessages((current) =>
        updateMessageInList(current, payload.messageId, (message) => ({
          ...message,
          feedback: {
            helpful: payload.helpful,
            notHelpful: payload.notHelpful,
            mine: message.feedback?.mine ?? null,
          },
        })),
      );
      setThread((current) =>
        current
          ? {
              ...current,
              replies: current.replies.map((reply) =>
                reply.id === payload.messageId
                  ? {
                      ...reply,
                      feedback: {
                        helpful: payload.helpful,
                        notHelpful: payload.notHelpful,
                        mine: reply.feedback?.mine ?? null,
                      },
                    }
                  : reply,
              ),
            }
          : current,
      );
    };

    const onAnnouncementAck = (payload: {
      messageId: string;
      count: number;
      userId: string;
    }) => {
      const apply = (message: Message): Message =>
        message.id === payload.messageId
          ? {
              ...message,
              acknowledgements: {
                count: payload.count,
                mine: message.acknowledgements?.mine || payload.userId === meRef.current.id,
              },
            }
          : message;
      setMessages((current) => current.map(apply));
      setThread((current) =>
        current
          ? { ...current, parent: apply(current.parent), replies: current.replies.map(apply) }
          : current,
      );
    };

    const onPinUpdate = (payload: { messageId: string; pinned: boolean }) => {
      setPinsVersion((value) => value + 1);
      const apply = (message: Message): Message =>
        message.id === payload.messageId ? { ...message, pinned: payload.pinned } : message;
      setMessages((current) => current.map(apply));
      setThread((current) =>
        current
          ? { ...current, parent: apply(current.parent), replies: current.replies.map(apply) }
          : current,
      );
    };

    const onWorkspaceDisabled = () => {
      window.location.reload();
    };

    const onConnect = () => setConnectionLost(false);
    const onDisconnect = () => setConnectionLost(true);

    socket.on('message:new', onMessageNew);
    socket.on('message:update', onMessageUpdate);
    socket.on('message:deleted', onMessageDeleted);
    socket.on('reaction:update', onReaction);
    socket.on('typing', onTyping);
    socket.on('presence', onPresence);
    socket.on('presence:init', onPresenceInit);
    socket.on('notice', onNotice);
    socket.on('draft:update', onDraftUpdate);
    const onTutorUpdate = () => void refreshTutor();
    socket.on('tutor:update', onTutorUpdate);
    socket.on('channel:created', onChannelCreated);
    socket.on('channel:updated', onChannelUpdated);
    socket.on('channels:update', onChannelsUpdate);
    socket.on('members:update', onMembersUpdate);
    socket.on('settings:update', onSettingsUpdate);
    socket.on('answered:question', onAnswered);
    socket.on('notification:new', onNotification);
    socket.on('question:update', onQuestionUpdate);
    socket.on('question:stage', onQuestionStage);
    socket.on('feedback:update', onFeedbackUpdate);
    socket.on('announcement:ack', onAnnouncementAck);
    socket.on('pin:update', onPinUpdate);
    socket.on('workspace:disabled', onWorkspaceDisabled);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('message:new', onMessageNew);
      socket.off('message:update', onMessageUpdate);
      socket.off('message:deleted', onMessageDeleted);
      socket.off('reaction:update', onReaction);
      socket.off('typing', onTyping);
      socket.off('presence', onPresence);
      socket.off('presence:init', onPresenceInit);
      socket.off('notice', onNotice);
      socket.off('draft:update', onDraftUpdate);
      socket.off('tutor:update', onTutorUpdate);
      socket.off('channel:created', onChannelCreated);
      socket.off('channel:updated', onChannelUpdated);
      socket.off('channels:update', onChannelsUpdate);
      socket.off('members:update', onMembersUpdate);
      socket.off('settings:update', onSettingsUpdate);
      socket.off('answered:question', onAnswered);
      socket.off('notification:new', onNotification);
      socket.off('question:update', onQuestionUpdate);
      socket.off('question:stage', onQuestionStage);
      socket.off('feedback:update', onFeedbackUpdate);
      socket.off('announcement:ack', onAnnouncementAck);
      socket.off('pin:update', onPinUpdate);
      socket.off('workspace:disabled', onWorkspaceDisabled);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [
    isAdmin,
    canReview,
    markRead,
    pushNotice,
    refreshChannels,
    refreshTriage,
    refreshTutor,
    refreshUsers,
    showToast,
  ]);

  useEffect(
    () => () => {
      disconnectSocket();
      for (const timer of toastTimers.current.values()) window.clearTimeout(timer);
      for (const timer of noticeTimers.current.values()) window.clearTimeout(timer);
      for (const timer of typingTimers.current.values()) window.clearTimeout(timer);
    },
    [],
  );

  useEffect(() => {
    const params = new URLSearchParams();
    if (studying) params.set('study', '');
    else {
      if (activeChannelId) params.set('c', activeChannelId);
      if (threadId) params.set('t', threadId);
    }
    const next = params.toString();
    if (window.location.hash.replace(/^#/, '') !== next) {
      window.history.replaceState(null, '', next ? `#${next}` : window.location.pathname);
    }
  }, [activeChannelId, threadId, studying]);

  useEffect(() => {
    if (studying) return;
    if (!activeChannelId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    setThread(null);
    api<{ messages: Message[]; hasMore: boolean }>(`/channels/${activeChannelId}/messages`)
      .then((result) => {
        if (cancelled) return;
        setMessages(result.messages);
        setHasMore(result.hasMore);
        markRead(activeChannelId);
      })
      .catch((err) => {
        if (!cancelled) showToast(errorMessage(err), 'warn');
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeChannelId, studying, markRead, showToast]);

  useEffect(() => {
    if (!activeChannelId || !threadId) {
      setThread(null);
      return;
    }
    let cancelled = false;
    setLoadingThread(true);
    api<ThreadPayload>(`/channels/${activeChannelId}/thread/${threadId}`)
      .then((result) => {
        if (!cancelled) setThread(result);
      })
      .catch((err) => {
        if (!cancelled) showToast(errorMessage(err), 'warn');
      })
      .finally(() => {
        if (!cancelled) setLoadingThread(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeChannelId, threadId, showToast]);

  const questionChannel = channels.find((channel) => channel.isQuestions) ?? null;
  const closeWelcome = useCallback(() => {
    markWelcomed(me.id);
    setModal(null);
  }, [me.id]);

  function selectChannel(channelId: string, openThreadId: string | null = null) {
    setStudying(false);
    setActiveChannelId(channelId);
    setThreadId(openThreadId);
  }

  /** Opens the question channel with the lesson already named, after anything typed there before. */
  function askAboutLesson(lesson: string) {
    if (!questionChannel) return;
    const key = `${me.id}.${questionChannel.id}`;
    const { text } = readUnsent(key);
    const about = t('study.lostDraft', { lesson });
    if (!text.includes(about.trim())) saveUnsent(key, { text: `${text ? `${text}\n` : ''}${about}` });
    selectChannel(questionChannel.id);
  }

  const jumpTo = useCallback(
    (channelId: string, messageId: string) => {
      setStudying(false);
      setActiveChannelId(channelId);
      setThreadId(messageId);
      setModal(null);
    },
    [],
  );

  async function sendMessage(body: string, attachments: UploadedFile[], anonymous = false) {
    if (!activeChannel) return;
    const result = await api<{ message: Message }>(`/channels/${activeChannel.id}/messages`, {
      body: {
        body,
        anonymous,
        attachments: attachments.map(({ fileId }) => ({ fileId })),
      },
    });
    if (anonymous) setAskedAnonymously((current) => new Set(current).add(result.message.id));
    setMessages((current) => dedupeAppend(current, result.message));
    markRead(activeChannel.id);
  }

  async function sendReply(body: string, attachments: UploadedFile[]) {
    if (!activeChannel || !thread) return;
    const result = await api<{ message: Message }>(`/channels/${activeChannel.id}/messages`, {
      body: {
        body,
        threadParentId: thread.parent.id,
        attachments: attachments.map(({ fileId }) => ({ fileId })),
      },
    });
    if (!socket.connected) {
      setThread((current) =>
        current && current.parent.id === result.message.threadParentId
          ? {
              ...current,
              parent: {
                ...current.parent,
                replyCount: current.parent.replyCount + 1,
                lastReplyAt: result.message.createdAt,
              },
              replies: dedupeAppend(current.replies, result.message),
            }
          : current,
      );
      setMessages((current) =>
        updateMessageInList(current, result.message.threadParentId!, (parent) => ({
          ...parent,
          replyCount: parent.replyCount + 1,
          lastReplyAt: result.message.createdAt,
        })),
      );
    }
  }

  async function loadEarlier() {
    if (!activeChannel || !messages.length) return;
    try {
      const result = await api<{ messages: Message[]; hasMore: boolean }>(
        `/channels/${activeChannel.id}/messages?before=${messages[0]!.createdAt}&limit=50`,
      );
      setMessages((current) => [...result.messages, ...current]);
      setHasMore(result.hasMore);
    } catch (err) {
      showToast(errorMessage(err), 'warn');
    }
  }

  async function react(message: Message, emoji: string) {
    try {
      const result = await api<{ active: boolean; count: number }>(`/messages/${message.id}/reactions`, {
        body: { emoji },
      });
      const event = {
        messageId: message.id,
        emoji,
        count: result.count,
        userId: meState.id,
        active: result.active,
      };
      setMessages((current) =>
        updateMessageInList(current, message.id, (item) => applyReaction(item, event, meState.id)),
      );
      setThread((current) =>
        current
          ? {
              ...current,
              parent: applyReaction(current.parent, event, meState.id),
              replies: current.replies.map((reply) =>
                reply.id === message.id ? applyReaction(reply, event, meState.id) : reply,
              ),
            }
          : current,
      );
    } catch (err) {
      showToast(errorMessage(err), 'warn');
    }
  }

  async function resolveMessage(messageId: string, resolved: boolean) {
    const result = await api<{
      messageId: string;
      questionState: 'open' | 'answered' | 'resolved';
      questionResolvedAt: number | null;
    }>(`/messages/${messageId}/resolve`, { body: { resolved } });
    setMessages((current) =>
      updateMessageInList(current, messageId, (message) => ({
        ...message,
        questionState: result.questionState,
        questionResolvedAt: result.questionResolvedAt,
      })),
    );
    setThread((current) =>
      current && current.parent.id === messageId
        ? {
            ...current,
            parent: {
              ...current.parent,
              questionState: result.questionState,
              questionResolvedAt: result.questionResolvedAt,
            },
          }
        : current,
    );
  }

  async function editMessage(messageId: string, body: string) {
    const result = await api<{ message: Message }>(`/messages/${messageId}`, {
      method: 'PATCH',
      body: { body },
    });
    setMessages((current) => updateMessageInList(current, messageId, () => result.message));
    setThread((current) =>
      current
        ? {
            ...current,
            parent: current.parent.id === messageId ? result.message : current.parent,
            replies: current.replies.map((reply) => (reply.id === messageId ? result.message : reply)),
          }
        : current,
    );
  }

  async function deleteMessage(messageId: string) {
    await api(`/messages/${messageId}`, { method: 'DELETE' });
    const deletingThreadParent = thread?.parent.id === messageId;
    setMessages((current) => current.filter((message) => message.id !== messageId));
    if (deletingThreadParent) {
      setThreadId(null);
      setThread(null);
      return;
    }
    setThread((current) =>
      current ? { ...current, replies: current.replies.filter((reply) => reply.id !== messageId) } : current,
    );
  }

  function emitTyping() {
    if (!activeChannelId) return;
    const last = lastTypingSent.current.get(activeChannelId) ?? 0;
    if (Date.now() - last < 2000) return;
    lastTypingSent.current.set(activeChannelId, Date.now());
    socket.emit('typing', { channelId: activeChannelId });
  }

  async function switchWorkspace(workspaceId: string) {
    try {
      await api('/auth/switch-workspace', { body: { workspaceId } });
      window.location.reload();
    } catch (err) {
      showToast(errorMessage(err), 'warn');
    }
  }

  async function createWorkspace() {
    const name = window.prompt('Name your new workspace:');
    if (!name?.trim()) return;
    try {
      const result = await api<{ workspaceId: string }>('/workspaces', {
        body: { name: name.trim() },
      });
      await api('/auth/switch-workspace', { body: { workspaceId: result.workspaceId } });
      window.location.reload();
    } catch (err) {
      showToast(errorMessage(err), 'warn');
    }
  }

  async function logout() {
    try {
      forgetUnsent();
      await api('/logout', { method: 'POST' });
    } catch {
    }
    disconnectSocket();
    onSignedOut();
  }


  async function openSettings(tab?: SettingsTab) {
    if (isAdmin) await refreshProviders();
    setModal({ type: 'settings', tab: tab ?? (isAdmin ? undefined : 'profile') });
  }

  function openWorkspaceSettings() {
    void openSettings(isAdmin ? 'workspace' : 'profile');
  }

  const typingName = activeChannelId ? typingByChannel[activeChannelId] ?? null : null;

  return (
    <div className={`app ${reading ? 'app-reading' : ''}`}>
      <a className="skip-link" href="#main-content">{t('nav.skip')}</a>
      <Sidebar
        workspace={workspace}
        me={meState}
        channels={channels}
        users={users}
        activeChannelId={studying ? null : activeChannelId}
        online={online}
        isAdmin={isAdmin}
        canReview={canReview}
        triageCount={triageCount}
        mobileOpen={mobileSidebarOpen}
        onSelectChannel={(id) => {
          setMobileSidebarOpen(false);
          selectChannel(id);
        }}
        onNewChannel={() => setModal({ type: 'new-channel' })}
        onNewDm={() => setModal({ type: 'new-dm' })}
        onOpenSettings={() => void openSettings('profile')}
        onOpenWorkspaceSettings={openWorkspaceSettings}
        onOpenAppearance={() => void openSettings('appearance')}
        onBrowseChannels={() => setModal({ type: 'browse' })}
        showStudy={canReview || Boolean(boot.studyAvailable)}
        tutor={tutor}
        huddles={huddle.huddles}
        onOpenTutor={() => void openTutor()}
        tutorChats={tutorChats}
        onOpenTutorChat={(id) => void openTutorChat(id)}
        studying={studying}
        onOpenStudy={() => {
          setMobileSidebarOpen(false);
          setThreadId(null);
          setStudying(true);
        }}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebarCollapse={() => setSidebarCollapsed((value) => !value)}
        onOpenKb={() => setModal({ type: 'kb' })}
        onOpenTriage={() => setModal({ type: 'triage' })}
        onLogout={() => void logout()}
        canInstall={install.way !== 'installed'}
        onInstall={() => setModal({ type: 'install' })}
        unreadNotifications={unreadNotifications}
        onOpenNotifications={() => setModal({ type: 'notifications' })}
        onOpenAnswers={() => setModal({ type: 'answers' })}
        onOpenEvents={() => setModal({ type: 'events' })}
        onGlobalSearch={(query) => {
          setSearchSeed(query);
          setModal({ type: 'search' });
        }}
        workspaces={workspaces}
        onSwitchWorkspace={(workspaceId) => void switchWorkspace(workspaceId)}
        onNewWorkspace={() => void createWorkspace()}
      />

      {studying ? (
        <Suspense fallback={<main className="main empty-main" id="main-content">{t('common.loading')}</main>}>
          <StudyView
            isAdmin={isAdmin}
            canReview={canReview}
            onToggleSidebar={() => setMobileSidebarOpen((open) => !open)}
            onFocusChange={setReading}
            onAsk={questionChannel ? askAboutLesson : undefined}
            onNotice={showToast}
          />
        </Suspense>
      ) : activeChannel ? (
        <ChannelView
          huddleState={huddle.huddles[activeChannel.id]}
          inHuddle={huddle.call?.channelId === activeChannel.id}
          huddleJoining={huddle.joining === activeChannel.id}
          onJoinHuddle={() => void huddle.join(activeChannel.id)}
          pairState={pair.sessions[activeChannel.id]}
          inPair={pair.session?.channelId === activeChannel.id}
          pairJoining={pair.joining === activeChannel.id}
          onOpenPair={pair.config && Object.keys(pair.config.runners).length ? () => void pair.start(activeChannel.id) : undefined}
          channel={activeChannel}
          users={users}
          me={meState}
          messages={messages}
          askedAnonymously={askedAnonymously}
          online={online}
          loading={loadingMessages}
          hasMore={hasMore}
          typingName={typingName}
          notices={notices}
          isAdmin={isAdmin}
          onSend={sendMessage}
          onReact={(message, emoji) => void react(message, emoji)}
          onEditMessage={editMessage}
          onDeleteMessage={deleteMessage}
          onResolveMessage={resolveMessage}
          onOpenThread={(message) => setThreadId(message.id)}
          onLoadMore={loadEarlier}
          onOpenChannelSettings={() => setModal({ type: 'channel-settings' })}
          onOpenChannelOptions={() => setModal({ type: 'channel-options' })}
          onDismissNotice={dismissNotice}
          onTyping={emitTyping}
          onNotice={showToast}
          onToggleSidebar={() => setMobileSidebarOpen((open) => !open)}
          onOpenPins={() => setModal({ type: 'pins' })}
          onOpenMembers={() => setModal({ type: 'members' })}
          onOpenSchedule={() => setModal({ type: 'schedule' })}
          canBroadcast={canBroadcast}
          onJump={jumpTo}
          unreadNotifications={unreadNotifications}
          onOpenNotifications={() => setModal({ type: 'notifications' })}
          pinsVersion={pinsVersion}
        />
      ) : (
        <main className="main empty-main" id="main-content" tabIndex={-1}>
          <div className="empty-state">
            <h2>{t('workspace.noChannels')}</h2>
            <p>{t('workspace.noChannelsBody')}</p>
          </div>
        </main>
      )}

      {mobileSidebarOpen ? (
        <button className="sidebar-scrim" onClick={() => setMobileSidebarOpen(false)} aria-label={t('nav.closeChannels')} />
      ) : null}

      {activeChannel && threadId && !studying ? (
        <ThreadPanel
          channel={activeChannel}
          thread={thread}
          loading={loadingThread}
          users={users}
          me={meState}
          online={online}
          settings={settings}
          canReview={canReview}
          isAdmin={isAdmin}
          canBroadcast={canBroadcast}
          notices={notices}
          onClose={() => setThreadId(null)}
          onSendReply={sendReply}
          onReact={(message, emoji) => void react(message, emoji)}
          onEditMessage={editMessage}
          onDeleteMessage={deleteMessage}
          onResolveMessage={resolveMessage}
          onDraftChange={(draft) =>
            setThread((current) => (current ? { ...current, draft } : current))
          }
          onDismissNotice={dismissNotice}
          onTyping={emitTyping}
          onNotice={showToast}
          onJump={jumpTo}
        />
      ) : null}

      {connectionLost ? <div className="connection-banner">{t('nav.reconnecting')}</div> : null}

      {modal?.type === 'settings' ? (
        <SettingsModal
          onJump={(channelId, messageId) => {
            setModal(null);
            jumpTo(channelId, messageId);
          }}
          me={meState}
          workspace={workspace}
          settings={settings}
          providers={providers}
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
          onNotice={showToast}
          onProvidersChange={setProviders}
          onSettingsSaved={(next) => setSettings(next)}
          onMeUpdated={(user) => {
            setMeState(user);
            void onBootChange({ ...boot, user });
          }}
          onMembersChanged={() => {
            void refreshUsers();
            void refreshChannels();
          }}
          initialTab={modal.type === 'settings' ? modal.tab : undefined}
        />
      ) : null}

      {modal?.type === 'kb' ? (
        <KbModal
          canManage={isAdmin}
          onClose={() => setModal(null)}
          onNotice={showToast}
          onOpenSettings={() => {
            setModal({ type: 'settings' });
          }}
        />
      ) : null}

      {modal?.type === 'pins' && activeChannel ? (
        <PinsModal
          channel={activeChannel}
          onClose={() => setModal(null)}
          onJump={jumpTo}
          onOpenChannel={(channelId) => {
            setModal(null);
            selectChannel(channelId);
          }}
        />
      ) : null}

      {modal?.type === 'members' && activeChannel ? (
        <MembersModal
          channel={activeChannel}
          users={users}
          me={meState}
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
          onManage={() => setModal({ type: 'channel-options' })}
          onMessage={async (person) => {
            try {
              const result = await api<{ channel: Channel }>('/dms', { body: { userIds: [person.id] } });
              setChannels((current) => (current.some((item) => item.id === result.channel.id) ? current : [...current, result.channel]));
              selectChannel(result.channel.id);
              setModal(null);
              void refreshChannels();
            } catch (err) {
              showToast(errorMessage(err), 'warn');
            }
          }}
        />
      ) : null}

      {modal?.type === 'schedule' && activeChannel ? (
        <ScheduleAnnouncementModal
          channel={activeChannel}
          onClose={() => setModal(null)}
          onNotice={showToast}
        />
      ) : null}

      {modal?.type === 'events' ? (
        <EventsModal
          canReview={canReview}
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
          onNotice={showToast}
        />
      ) : null}

      {modal?.type === 'search' ? (
        <SearchModal
          initialQuery={searchSeed}
          onClose={() => setModal(null)}
          onJump={jumpTo}
          onOpenChannel={(channelId) => {
            setModal(null);
            selectChannel(channelId);
          }}
        />
      ) : null}

      {modal?.type === 'answers' ? (
        <AnswerLibraryModal onClose={() => setModal(null)} onJump={jumpTo} />
      ) : null}

      {modal?.type === 'notifications' ? (
        <NotificationsModal
          onClose={() => setModal(null)}
          onJump={jumpTo}
          onOpenChannel={(channelId) => {
            setModal(null);
            selectChannel(channelId);
          }}
          onRead={() => void refreshNotifications()}
        />
      ) : null}

      {modal?.type === 'triage' ? (
        <TriageModal onClose={() => setModal(null)} onJump={jumpTo} onNotice={showToast} />
      ) : null}

      {modal?.type === 'new-channel' ? (
        <NewChannelModal
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
          onCreated={(channel) => {
            setChannels((current) => [...current, channel]);
            selectChannel(channel.id);
            setModal(null);
            void refreshChannels();
          }}
        />
      ) : null}

      {modal?.type === 'new-dm' ? (
        <NewDmModal
          users={users}
          me={meState}
          onClose={() => setModal(null)}
          onCreated={(channel) => {
            setChannels((current) =>
              current.some((item) => item.id === channel.id) ? current : [...current, channel],
            );
            selectChannel(channel.id);
            setModal(null);
            void refreshChannels();
          }}
        />
      ) : null}

      {modal?.type === 'browse' ? (
        <BrowseChannelsModal
          onClose={() => setModal(null)}
          onNotice={showToast}
          onJoined={(channelId) => {
            setModal(null);
            setStudying(false);
            setActiveChannelId(channelId);
            void refreshChannels();
          }}
        />
      ) : null}

      {modal?.type === 'install' ? <InstallGuide way={install.way} iosBrowser={install.iosBrowser} onClose={() => setModal(null)} /> : null}
      {installCard && !modal && shouldShowCard(install.way) ? (
        <InstallCard way={install.way} iosBrowser={install.iosBrowser} onClose={() => setInstallCard(false)} />
      ) : null}
      {modal?.type === 'welcome' ? (
        <WelcomeModal
          me={meState}
          emailAvailable={Boolean(boot.emailAvailable)}
          workspaceName={workspace.name}
          questionChannel={questionChannel?.name ?? null}
          tutorName={tutor?.enabled ? tutor.name : null}
          onAsk={() => {
            markWelcomed(me.id);
            setModal(null);
            if (questionChannel) selectChannel(questionChannel.id);
          }}
          onClose={closeWelcome}
        />
      ) : null}

      {modal?.type === 'channel-options' && activeChannel ? (
        <ChannelOptionsModal
          channel={activeChannel}
          users={users}
          me={meState}
          isAdmin={isAdmin}
          onClose={() => setModal(null)}
          onUpdated={(patch) => {
            if (Object.keys(patch).length) {
              setChannels((current) =>
                current.map((channel) =>
                  channel.id === activeChannel.id ? { ...channel, ...patch } : channel,
                ),
              );
            }
            void refreshChannels();
          }}
          onLeft={() => {
            setModal(null);
            void refreshChannels();
          }}
          onDeleted={() => {
            setModal(null);
            setActiveChannelId(null);
            void refreshChannels();
          }}
          onNotice={showToast}
        />
      ) : null}

      {modal?.type === 'channel-settings' && activeChannel ? (
        <ChannelSettingsModal
          channel={activeChannel}
          onClose={() => setModal(null)}
          onSaved={(patch) => {
            setChannels((current) =>
              current.map((channel) =>
                channel.id === activeChannel.id ? { ...channel, ...patch } : channel,
              ),
            );
            setModal(null);
          }}
        />
      ) : null}

      {huddle.call ? (
        <HuddlePanel
          call={huddle.call}
          state={huddle.huddles[huddle.call.channelId]}
          users={users}
          me={meState}
          channelLabel={(() => {
            const c = channels.find((channel) => channel.id === huddle.call!.channelId);
            return c ? (c.type === 'dm' ? c.displayName : `#${c.name}`) : t('huddle.title');
          })()}
          onOpenChannel={() => selectChannel(huddle.call!.channelId)}
          onLeave={huddle.leave}
          onNotice={showToast}
        />
      ) : null}

      {pair.session && pair.session.state ? (
        <PairPanel
          session={pair.session}
          users={users}
          me={meState}
          channelLabel={(() => {
            const c = channels.find((channel) => channel.id === pair.session!.channelId);
            return c ? (c.type === 'dm' ? c.displayName : `#${c.name}`) : '';
          })()}
          open={pair.open}
          onOpenChange={pair.setOpen}
          onLeave={pair.leave}
          onPost={async (text) => {
            await api(`/channels/${pair.session!.channelId}/messages`, { body: { body: text, attachments: [] } });
          }}
          onShareScreen={async () => {
            const channelId = pair.session!.channelId;
            const call = huddle.call?.channelId === channelId ? huddle.call : await huddle.join(channelId);
            if (call && !call.screen) await call.setScreen(true).catch((error: Error) => showToast(error.message, 'warn'));
          }}
          onNotice={showToast}
        />
      ) : null}

      <Toasts toasts={toasts} onDismiss={dismissNotice} />
    </div>
  );
}
