import { useEffect, useState } from 'react';
import type { Draft, OpenQuestion } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtRelative, fmtTime } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

export function TriageModal({
  onClose,
  onJump,
  onNotice,
}: {
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'active' | 'failed' | 'questions'>('active');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [questions, setQuestions] = useState<OpenQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load(nextMode = mode) {
    setLoading(true);
    setError('');
    try {
      if (nextMode === 'questions') {
        const result = await api<{ questions: OpenQuestion[] }>('/admin/questions?status=open');
        setQuestions(result.questions);
      } else {
        const result = await api<{ drafts: Draft[] }>(`/admin/drafts?status=${nextMode}`);
        setDrafts(result.drafts);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(mode);
  }, [mode]);

  async function claimAndOpen(draft: Draft) {
    setBusyId(draft.id);
    try {
      if (draft.status === 'ready') {
        await api(`/admin/drafts/${draft.id}/claim`, { method: 'POST' });
      }
      onJump(draft.channelId, draft.questionMessageId);
      onClose();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal
      title={t('triage.title')}
      subtitle={t('triage.subtitle')}
      onClose={onClose}
      size="lg"
    >
      <div className="modal-tabs">
        <button className={mode === 'active' ? 'on' : ''} onClick={() => setMode('active')}>
          Active
        </button>
        <button className={mode === 'failed' ? 'on' : ''} onClick={() => setMode('failed')}>
          Failed
        </button>
        <button className={mode === 'questions' ? 'on' : ''} onClick={() => setMode('questions')}>
          Open questions
        </button>
        <button className="ghost-tab" onClick={() => void load()}>
          <Icon name="refresh" size={14} /> Refresh
        </button>
      </div>

      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading">
          <span className="spinner" /> Loading drafts…
        </div>
      ) : mode === 'questions' ? (
        questions.length ? (
          <div className="triage-list">
            {questions.map((question) => (
              <div className="triage-row" key={question.id}>
                <div className="triage-main">
                  <div className="triage-title">
                    <span className={`status-dot status-${question.questionState}`} />
                    #{question.channelName} · {question.author.name}
                    <span className="muted"> · {fmtRelative(question.createdAt)}</span>
                  </div>
                  <div className="triage-question">{question.body.replace(/<@[a-zA-Z0-9-]+>/g, '@member').slice(0, 220)}</div>
                  <div className="triage-meta">
                    <span className={`status-pill status-${question.questionState}`}>
                      {question.questionState}
                    </span>
                    <span>
                      {question.replyCount} {question.replyCount === 1 ? 'reply' : 'replies'}
                    </span>
                    {question.draftStatus ? <span>draft: {question.draftStatus}</span> : null}
                  </div>
                </div>
                <div className="triage-actions">
                  <button
                    className="btn btn-small btn-primary"
                    onClick={() => {
                      onJump(question.channelId, question.id);
                      onClose();
                    }}
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Icon name="check" size={28} />
            <h3>{t('triage.noOpen')}</h3>
            <p>{t('triage.noOpenBody')}</p>
          </div>
        )
      ) : drafts.length ? (
        <div className="triage-list">
          {drafts.map((draft) => (
            <div className="triage-row" key={draft.id}>
              <div className="triage-main">
                <div className="triage-title">
                  <span className={`status-dot status-${draft.status}`} />
                  {draft.tutorChat ? t('tutor.privateChat') : `#${draft.channelName}`} · {draft.requestedBy.name ?? 'member'}
                  <span className="muted"> · {fmtRelative(draft.createdAt)}</span>
                </div>
                <div className="triage-question">{draft.questionText.slice(0, 220)}</div>
                <div className="triage-meta">
                  <span className={`status-pill status-${draft.status}`}>
                    {draft.status === 'drafting'
                      ? 'Drafting'
                      : draft.status === 'claimed'
                        ? `Claimed by ${draft.claimedBy?.name ?? 'an admin'}`
                        : draft.status === 'failed'
                          ? 'Failed'
                          : 'Awaiting review'}
                  </span>
                  {draft.reusedFrom ? <span className="status-pill reuse">{t('triage.reused')}</span> : null}
                  {draft.claimedAt ? <span>Claimed {fmtTime(draft.claimedAt)}</span> : null}
                  {draft.error ? <span className="triage-error">{draft.error}</span> : null}
                </div>
              </div>
              <div className="triage-actions">
                <button
                  className="btn btn-small btn-primary"
                  disabled={busyId === draft.id || draft.status === 'drafting'}
                  onClick={() => void claimAndOpen(draft)}
                >
                  {draft.status === 'ready' ? 'Claim & open' : 'Open thread'}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <Icon name="check" size={28} />
          <h3>{mode === 'active' ? 'Nothing waiting for review' : 'No failed drafts'}</h3>
          <p>
            {mode === 'active'
              ? 'When someone asks in a question channel, the AI draft will appear here and inline in the thread.'
              : 'Failed drafts are shown here so admins can still answer the question manually.'}
          </p>
        </div>
      )}
    </Modal>
  );
}
