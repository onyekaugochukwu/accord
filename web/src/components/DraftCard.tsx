import { useEffect, useRef, useState } from 'react';
import type { Citation, Draft, User, WorkspaceSettings } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtRelative, fmtTime, safeUrl } from '../lib/format';
import { Icon } from './Icon';
import { MarkdownToolbar } from './MarkdownToolbar';
import { useI18n } from '../i18n';

interface Props {
  draft: Draft;
  me: User;
  users: User[];
  settings: WorkspaceSettings | null;
  onDraftChange: (draft: Draft) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onJump: (channelId: string, messageId: string) => void;
}

type Mode = 'review' | 'edit' | 'reject';

function citationMeta(citation: Citation): string {
  const parts: string[] = [];
  if (citation.page) parts.push(`page ${citation.page}`);
  if (citation.start !== undefined && citation.start !== null) {
    const minutes = Math.floor(citation.start / 60);
    const seconds = Math.round(citation.start % 60);
    parts.push(`@ ${minutes}:${String(seconds).padStart(2, '0')}`);
  }
  if (citation.approvedBy) parts.push(`approved by ${citation.approvedBy}`);
  return parts.join(' · ');
}

export function DraftCard({ draft, me, settings, onDraftChange, onNotice, onJump }: Props) {
  const { t } = useI18n();
  const [text, setText] = useState(draft.draft);
  const [answer, setAnswer] = useState('');
  const [mode, setMode] = useState<Mode>('review');
  const [addToKb, setAddToKb] = useState(false);
  const [addOwnToKb, setAddOwnToKb] = useState(true);
  const [busy, setBusy] = useState<'claim' | 'release' | 'approve' | 'reject' | null>(null);
  const [error, setError] = useState('');
  const loadedKey = useRef('');
  const editRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const key = `${draft.id}:${draft.status}`;
    if (loadedKey.current !== key) {
      loadedKey.current = key;
      setText(draft.draft);
      setMode('review');
      setAnswer('');
      setError('');
    }
  }, [draft.id, draft.status, draft.draft]);

  if (draft.status === 'approved' || draft.status === 'rejected') return null;

  if (draft.status === 'drafting') {
    return (
      <div className="draft-card drafting">
        <div className="draft-head">
          <span className="draft-badge"><Icon name="spark" size={13} /> {t('draft.ai')}</span>
          <span className="draft-status">{t('draft.drafting')}</span>
        </div>
        <div className="draft-question">{draft.questionText || 'Preparing a draft from the knowledge base…'}</div>
        <div className="draft-loading">
          <span className="spinner" /> Searching the knowledge base and drafting an answer for admin review.
        </div>
      </div>
    );
  }

  if (draft.status === 'failed') {
    return (
      <div className="draft-card failed">
        <div className="draft-head">
          <span className="draft-badge"><Icon name="warn" size={13} /> {t('draft.failed')}</span>
          <span className="draft-status">{draft.questionText ? 'Needs a human' : 'Failed'}</span>
        </div>
        <p className="draft-error">{draft.error || 'The AI provider did not return a draft.'}</p>
        <p className="draft-hint">
          Your question is still posted. Reply in the thread with your own answer — no draft will be sent.
        </p>
      </div>
    );
  }

  const claimedByMe = draft.claimedBy?.id === me.id;
  const claimedByOther = Boolean(draft.claimedBy && draft.claimedBy.id !== me.id);
  const attribution =
    settings?.attribution === 'bot'
      ? `Will post as Accord AI, approved by ${me.name}`
      : `Will post as ${me.name} (via Accord AI)`;

  async function claim() {
    setBusy('claim');
    setError('');
    try {
      const result = await api<{ draft: Draft }>(`/admin/drafts/${draft.id}/claim`, { method: 'POST' });
      onDraftChange(result.draft);
      setText(result.draft.draft);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function release() {
    setBusy('release');
    setError('');
    try {
      const result = await api<{ draft: Draft }>(`/admin/drafts/${draft.id}/release`, { method: 'POST' });
      onDraftChange(result.draft);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function publish(finalText: string) {
    if (!finalText.trim()) {
      setError('Add an answer before publishing.');
      return;
    }
    setBusy('approve');
    setError('');
    try {
      const result = await api<{ draft: Draft }>(`/admin/drafts/${draft.id}/approve`, {
        body: { text: finalText, addToKb },
      });
      onDraftChange(result.draft);
      onNotice('Answer published to the thread.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    setBusy('reject');
    setError('');
    try {
      const result = await api<{ draft: Draft }>(`/admin/drafts/${draft.id}/reject`, {
        body: { answer: answer.trim() || undefined, addToKb: Boolean(answer.trim()) && addOwnToKb },
      });
      onDraftChange(result.draft);
      onNotice(
        answer.trim() ? 'Your answer was posted and the draft was rejected.' : 'Draft dismissed.',
        'success',
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function startEditing() {
    setText(draft.draft);
    setMode('edit');
    setError('');
  }

  return (
    <div className="draft-card">
      <div className="draft-head">
        <span className="draft-badge"><Icon name="spark" size={13} /> {t('draft.ai')} draft</span>
        <span className={`draft-status status-${draft.status}`}>
          {draft.status === 'claimed'
            ? draft.claimedBy
              ? `${draft.claimedBy.name} is reviewing`
              : 'Reviewing'
            : 'Awaiting review'}
        </span>
      </div>
      <div className="draft-meta">
        <span>{t('draft.reviewersOnly')}</span>
        {draft.provider ? <span>{draft.provider}{draft.model ? ` · ${draft.model}` : ''}</span> : null}
        <span>prompt v{draft.promptVersion ?? 1}</span>
        {draft.usage?.tokensOut ? <span>{draft.usage.tokensIn ?? 0} in / {draft.usage.tokensOut} out tokens</span> : null}
      </div>

      {draft.reusedFrom ? (
        <div className="draft-reuse">
          <Icon name="refresh" size={15} />
          <div>
            <strong>{t('draft.reused')}</strong> from {draft.reusedApprovedBy ? draft.reusedApprovedBy : 'an admin'}
            {draft.citations[0]?.approvedAt ? ` · ${fmtRelative(draft.citations[0].approvedAt)}` : ''}. No new LLM call
            was made.
            {draft.citations[0]?.messageId && draft.citations[0]?.channelId ? (
              <button
                className="link-btn"
                onClick={() => onJump(draft.citations[0]!.channelId!, draft.citations[0]!.messageId!)}
              >
                Open original answer
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {claimedByOther ? (
        <div className="draft-lock">
          <Icon name="lock" size={15} />
          {draft.claimedBy?.name} claimed this at {draft.claimedAt ? fmtTime(draft.claimedAt) : 'recently'}.
          They must release it before you can edit or publish.
        </div>
      ) : null}

      <div className="draft-body">
        {claimedByMe && mode === 'edit' ? (
          <div className="draft-editor-wrap">
            <textarea
              ref={editRef}
              className="draft-editor"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={Math.min(18, Math.max(6, text.split('\n').length + 2))}
              autoFocus
            />
            <div className="composer-toolbar draft-toolbar">
              <MarkdownToolbar textareaRef={editRef} value={text} onChange={setText} />
              <span className="inline-editor-hint">{t('markdown.label')}</span>
            </div>
          </div>
        ) : (
          <pre className="draft-preview">{draft.draft}</pre>
        )}
      </div>

      {error ? <div className="form-error">{error}</div> : null}

      {!draft.claimedBy ? (
        <div className="draft-actions">
          <button className="btn btn-primary" onClick={() => void claim()} disabled={busy !== null}>
            {busy === 'claim' ? 'Claiming…' : 'Claim & review'}
          </button>
          <span className="draft-attribution">{attribution}</span>
        </div>
      ) : claimedByOther ? (
        <div className="draft-waiting">
          <span className="spinner" /> Waiting for {draft.claimedBy?.name ?? 'another admin'} to release or publish.
        </div>
      ) : mode === 'review' ? (
        <>
          <div className="draft-attribution">{attribution}</div>
          <label className="check-row">
            <input type="checkbox" checked={addToKb} onChange={(event) => setAddToKb(event.target.checked)} />
            Also add this answer to the knowledge base
          </label>
          <div className="draft-actions">
            <button
              className="btn btn-primary"
              onClick={() => void publish(draft.draft)}
              disabled={busy !== null || !draft.draft.trim()}
            >
              {busy === 'approve' ? 'Publishing…' : 'Accept AI response'}
            </button>
            <button className="btn btn-ghost" onClick={startEditing} disabled={busy !== null}>
              Edit AI response
            </button>
            <button className="btn btn-ghost" onClick={() => setMode('reject')} disabled={busy !== null}>
              Reject
            </button>
          </div>
          <div className="draft-release-row">
            <button className="link-btn" onClick={() => void release()} disabled={busy !== null}>
              Release claim
            </button>
          </div>
        </>
      ) : mode === 'edit' ? (
        <>
          <div className="draft-attribution">{attribution}</div>
          <label className="check-row">
            <input type="checkbox" checked={addToKb} onChange={(event) => setAddToKb(event.target.checked)} />
            Also add this answer to the knowledge base
          </label>
          <div className="draft-actions">
            <button
              className="btn btn-primary"
              onClick={() => void publish(text)}
              disabled={busy !== null || !text.trim()}
            >
              {busy === 'approve' ? 'Publishing…' : 'Publish edited response'}
            </button>
            <button className="btn btn-ghost" onClick={() => setMode('review')} disabled={busy !== null}>
              Cancel edit
            </button>
          </div>
          <div className="draft-release-row">
            <button className="link-btn" onClick={startEditing} disabled={busy !== null}>
              Restore AI draft
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="reject-panel">
            <label className="field">
              <span>{t('draft.yourAnswer')}</span>
              <textarea
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                rows={5}
                placeholder={t('draft.writeAnswer')}
              />
            </label>
            <label className="check-row">
              <input type="checkbox" checked={addOwnToKb} onChange={(event) => setAddOwnToKb(event.target.checked)} />
              Add my answer to the knowledge base (turns this into a reusable answer)
            </label>
          </div>
          <div className="draft-actions">
            <button className="btn btn-primary" onClick={() => void reject()} disabled={busy !== null}>
              {busy === 'reject' ? 'Posting…' : answer.trim() ? 'Post my answer' : 'Reject draft'}
            </button>
            <button className="btn btn-ghost" onClick={() => setMode('review')} disabled={busy !== null}>
              Cancel
            </button>
          </div>
        </>
      )}

      {draft.citations.length ? (
        <details className="draft-sources">
          <summary>Sources for verification ({draft.citations.length})</summary>
          <ul>
            {draft.citations.map((citation) => (
              <li key={citation.label}>
                <span className="cite-chip">[{citation.label}]</span>
                {safeUrl(citation.url) ? (
                  <a href={safeUrl(citation.url)!} target="_blank" rel="noreferrer noopener">
                    {citation.title}
                  </a>
                ) : (
                  <span>{citation.title}</span>
                )}
                {citationMeta(citation) ? <span className="cite-meta"> · {citationMeta(citation)}</span> : null}
                {citation.kind === 'reuse' && citation.channelId && citation.messageId ? (
                  <button className="link-btn" onClick={() => onJump(citation.channelId!, citation.messageId!)}>
                    open
                  </button>
                ) : null}
                {citation.excerpt ? <p className="cite-excerpt">{citation.excerpt}</p> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

    </div>
  );
}
