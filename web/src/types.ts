export interface User {
  id: string;
  name: string;
  /** Unique in the workspace. The AI account has none. */
  username?: string;
  email?: string;
  avatar: string;
  role: 'admin' | 'member' | 'bot' | string;
  canReview?: boolean;
  mfaEnabled?: boolean;
  emailVerified?: boolean;
  mustChangePassword?: boolean;
  locale?: string;
  disabled?: number;
  createdAt?: number;
}

export interface Channel {
  id: string;
  name: string;
  type: 'channel' | 'dm';
  topic: string;
  isQuestions: boolean;
  isAnnouncements: boolean;
  aiAutoPublish?: boolean;
  isTutor?: boolean;
  tutorStudentId?: string | null;
  isPrivate: boolean;
  groupIds: string[];
  kbScopes: string[];
  webSearch?: 'default' | 'off' | 'on';
  webDomains?: string[];
  webDailyLimit?: number;
  createdBy: string | null;
  createdAt: number;
  starred: boolean;
  position: number;
  canInvite: boolean;
  unread: number;
  memberIds: string[];
  /** People who can open the channel (everyone in the workspace for a public channel). */
  memberCount?: number;
  displayName: string;
  avatar: string | null;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string | null;
  /** Null for files sent before Accord stored them on the server. */
  fileId: string | null;
}

export interface Reaction {
  emoji: string;
  count: number;
  me: boolean;
}

export interface Citation {
  kind: 'kb' | 'web' | 'reuse';
  label: string;
  title: string;
  url?: string | null;
  page?: number;
  start?: number;
  end?: number;
  excerpt?: string;
  documentId?: string;
  hasFile?: boolean;
  messageId?: string;
  channelId?: string;
  approvedBy?: string;
  approvedAt?: number;
}

export interface Message {
  id: string;
  channelId: string;
  userId: string;
  body: string;
  kind: 'user' | 'ai_answer' | 'system' | string;
  metadata: {
    viaAI?: boolean;
    approvedBy?: { id: string; name: string };
    attribution?: 'admin' | 'bot';
    citations?: Citation[];
    reused?: boolean;
    tutor?: boolean;
    tutorAsked?: boolean;
    tutorReply?: boolean;
    autoPublished?: boolean;
    [key: string]: unknown;
  };
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
  threadParentId: string | null;
  author: { id: string; name: string; avatar: string; role: string } | null;
  attachments: Attachment[];
  reactions: Reaction[];
  replyCount: number;
  lastReplyAt: number | null;
  questionState: 'open' | 'answered' | 'resolved' | null;
  questionStage?: 'drafting' | 'review' | 'staff' | null;
  questionResolvedAt: number | null;
  anonymous: boolean;
  pinned: boolean;
  feedback: { helpful: number; notHelpful: number; mine: boolean | null } | null;
  acknowledgements: { count: number; mine: boolean } | null;
}

export interface Draft {
  id: string;
  channelId: string;
  channelName: string;
  tutorChat?: boolean;
  questionMessageId: string;
  questionText: string;
  requestedBy: { id: string; name: string | null };
  targetAdmin: { id: string; name: string | null } | null;
  status: 'drafting' | 'ready' | 'claimed' | 'approved' | 'rejected' | 'failed' | string;
  draft: string;
  citations: Citation[];
  provider: string | null;
  model: string | null;
  promptVersion?: number;
  usage: { tokensIn?: number; tokensOut?: number };
  reusedFrom: string | null;
  reusedApprovedBy: string | null;
  error: string | null;
  claimedBy: { id: string; name: string | null } | null;
  claimedAt: number | null;
  claimExpiresAt: number | null;
  publishedMessageId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ThreadPayload {
  parent: Message;
  replies: Message[];
  draft: Draft | null;
}

export interface WorkspaceSettings {
  attribution: 'admin' | 'bot';
  maxQuestionChars: number;
  /** 0 means unlimited. */
  rateLimitCount: number;
  rateLimitWindowMinutes: number;
  dailyTokenBudget: number;
  dedupeEnabled: boolean;
  dedupeThreshold: number;
  dedupeDays: number;
  claimTimeoutMinutes: number;
  aiPaused: boolean;
  systemPromptExtra: string;
  inviteExpiresAt: number | null;
  allowedEmailDomains: string[];
  redactPii: boolean;
  messageRetentionDays: number;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupRetention: number;
  requireEmailVerification: boolean;
  promptTemplate: string;
  promptVersion: number;
  locale?: string;
  theme?: 'light' | 'dark' | 'system';
  broadcastMentionPermission: 'admins' | 'moderators' | 'members';
  draftWithoutTag: boolean;
  instantPassages: boolean;
  reviewReminderHours: number;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  createdAt: number;
  inviteCode?: string;
  settings?: WorkspaceSettings;
  disabled?: boolean;
  disabledAt?: number | null;
}

export interface WorkspaceChoice {
  id: string;
  name: string;
  userId: string;
  role: string;
  current: boolean;
}

export interface Bootstrap {
  needsSetup: boolean;
  authenticated: boolean;
  user?: User;
  workspace?: WorkspaceInfo;
  channels?: Channel[];
  users?: User[];
  onlineUserIds?: string[];
  isAdmin?: boolean;
  isReviewer?: boolean;
  workspaceName?: string;
  workspaceDisabled?: boolean;
  passwordResetEnabled?: boolean;
  locale?: string;
  theme?: string;
  canBroadcast?: boolean;
  emailAvailable?: boolean;
  /** Lessons are published, so members can study. */
  studyAvailable?: boolean;
  workspaces?: WorkspaceChoice[];
}

export interface ProviderSummary {
  kind: string;
  provider: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  extra: Record<string, unknown>;
  updatedAt: number | null;
  /** Not chosen by an admin: the server's default (the built-in embedding model). */
  isDefault?: boolean;
}

export interface EmbeddingStatus {
  provider: string;
  model: string | null;
  total: number;
  embedded: number;
  running: boolean;
  error: string | null;
  builtin: { state: 'not-downloaded' | 'downloading' | 'loading' | 'ready' | 'error'; received?: number; total?: number | null; error?: string } | null;
}

export interface ProvidersMap {
  chat: ProviderSummary | null;
  chatFallback: ProviderSummary | null;
  embedding: ProviderSummary | null;
  search: ProviderSummary | null;
}

export interface KbDocument {
  id: string;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  tags: string[];
  createdBy: string | null;
  createdAt: number;
  updatedAt: number | null;
  version: number;
  syncEnabled: boolean;
  syncIntervalHours: number;
  lastSyncedAt: number | null;
  chunkCount: number;
  hasFile: boolean;
  embeddedCount: number;
}

export interface OffsiteStatus {
  configured: boolean;
  problem: string | null;
  running: boolean;
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  warning: string | null;
  overdue: boolean;
  historyDays: number;
}

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  channelId: string | null;
  messageId: string | null;
  threadId: string | null;
  readAt: number | null;
  createdAt: number;
  actor: { id: string; name: string; avatar: string } | null;
  channelName: string | null;
}

export interface SearchMessageResult {
  id: string;
  channelId: string;
  channelName: string;
  channelType: string;
  threadId: string | null;
  body: string;
  snippet: string;
  createdAt: number;
  kind: string;
  authorName: string;
  authorAvatar: string;
  jumpMessageId: string;
}

export interface SearchAnswerResult {
  id: string;
  channelId: string;
  channelName: string;
  question: string;
  answer: string;
  questionMessageId: string;
  answerMessageId: string | null;
  approvedBy: string | null;
  approvedAt: number;
  tags: string[];
  citations: Citation[];
}

export interface LibraryAnswer {
  id: string;
  channelId: string;
  channelName: string;
  question: string;
  answer: string;
  questionMessageId: string;
  answerMessageId: string | null;
  approvedBy: string | null;
  approvedAt: number;
  tags: string[];
  citations: Citation[];
  feedback: { helpful: number; notHelpful: number } | null;
}

export interface OpenQuestion {
  id: string;
  channelId: string;
  channelName: string;
  author: { id: string; name: string; avatar: string };
  body: string;
  createdAt: number;
  questionState: string;
  replyCount: number;
  draftStatus: string | null;
}

export interface AnswerGap {
  questionMessageId: string;
  channelId: string;
  channelName: string;
  question: string;
  reason: 'rejected' | 'not_helpful' | 'no_source' | 'failed';
  createdAt: number;
}

export interface QualityStats {
  drafts: Record<string, number>;
  reuse: number;
  feedback: { helpful: number; notHelpful: number; total: number };
  tokensUsed: number;
  openQuestions: number;
  resolvedQuestions: number;
}

export interface SsoSummary {
  enabled: boolean;
  issuer: string;
  clientId: string;
  hasSecret: boolean;
  scopes: string;
  allowCreate: boolean;
  allowedDomains: string[];
  redirectUri: string;
  updatedAt: number | null;
}

export interface NotificationPreferences {
  emailMentions: boolean;
  emailReplies: boolean;
  emailDrafts: boolean;
  emailAnswers: boolean;
  emailAnnouncements: boolean;
  pushMentions: boolean;
  pushReplies: boolean;
  pushDrafts: boolean;
  pushAnswers: boolean;
  pushAnnouncements: boolean;
  emailDigest: boolean;
  lastDigestAt: number | null;
}

export interface CalendarEvent {
  id: string;
  channelId: string | null;
  channelName: string | null;
  title: string;
  description: string;
  startAt: number;
  endAt: number | null;
  location: string;
  url: string;
  createdBy: string | null;
  createdAt: number;
}

export interface ScheduledAnnouncement {
  id: string;
  body: string;
  scheduledAt: number;
  status: string;
  createdAt: number;
}

export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: number;
  lastSeen: number | null;
  expiresAt: number;
  current: boolean;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  memberIds: string[];
  channelIds: string[];
}

export interface ExpectedSource {
  document: string[];
  pages?: [number, number];
  passage?: string;
}

export interface RetrievalResult {
  k: number;
  documentRank: number | null;
  pageRank: number | null;
  top: { title: string; page?: number }[];
  checkedAt: number;
}

export interface RetrievalSummary {
  checked: number;
  skipped: number;
  documentAt1: number;
  documentAt3: number;
  documentAtK: number;
  pageAtK: number;
  mrr: number;
  k: number;
  byNote: { note: string; checked: number; documentAtK: number }[];
  missed: { id: string; question: string; top: RetrievalResult['top'] }[];
}

export interface RetrievalHistoryEntry {
  at: number;
  checked: number;
  documentAt1: number;
  documentAt3: number;
  documentAtK: number;
  pageAtK: number;
  mrr: number;
}

export interface AiEval {
  id: string;
  question: string;
  expectedKeywords: string[];
  tags: string[];
  expectedSources: ExpectedSource[];
  note: string;
  sourceMessageId: string | null;
  lastRetrieval: RetrievalResult | null;
  createdBy: string | null;
  lastScore: number | null;
  lastStatus: string | null;
  lastRunAt: number | null;
}

export interface AuditEntry {
  id: string;
  actor: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: string;
  createdAt: number;
}

export interface KbSearchResult {
  label: string;
  documentId: string;
  title: string;
  sourceUrl: string | null;
  sourceType: string;
  page?: number;
  start?: number;
  end?: number;
  excerpt: string;
  score: number;
  vectorScore: number | null;
  keywordRank: number | null;
  citation: string;
  tags: string[];
}

export interface EphemeralNotice {
  id: string;
  text: string;
  kind?: 'info' | 'warn' | 'success';
  channelId?: string;
  threadId?: string;
  createdAt?: number;
}

export interface TutorStatus {
  enabled: boolean;
  name: string;
  avatar: string | null;
  botId: string | null;
  channelId: string | null;
  dailyLimit: number;
  usedToday: number;
  ready: boolean;
}

export interface TutorChatSummary {
  id: string;
  studentId: string;
  studentName: string;
  avatar: string;
  lastAt: number | null;
  messages: number;
  waiting: number;
}
