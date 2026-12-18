import { useEffect, useState } from 'react';
import type { LibraryAnswer } from '../types';
import { api, errorMessage } from '../lib/api';
import { citationHref } from '../lib/files';
import { fmtClock } from '../lib/text';
import { fmtRelative, renderBody } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

export function AnswerLibraryModal({
  onClose,
  onJump,
}: {
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [answers, setAnswers] = useState<LibraryAnswer[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load(nextQuery = query, nextTag = tag) {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (nextQuery.trim()) params.set('q', nextQuery.trim());
      if (nextTag) params.set('tag', nextTag);
      const result = await api<{ answers: LibraryAnswer[]; tags: string[] }>(
        `/answers${params.toString() ? `?${params.toString()}` : ''}`,
      );
      setAnswers(result.answers);
      setTags(result.tags);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load('', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal
      title={t('answers.title')}
      subtitle={t('answers.subtitle')}
      onClose={onClose}
      size="lg"
    >
      <form
        className="search-form"
        onSubmit={(event) => {
          event.preventDefault();
          void load();
        }}
      >
        <Icon name="search" size={17} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('answers.placeholder')}
        />
        <button className="btn btn-primary btn-small">{t('search.button')}</button>
      </form>

      {tags.length ? (
        <div className="tag-options library-tags">
          <button className={`tag-chip ${!tag ? 'on' : ''}`} onClick={() => { setTag(''); void load(query, ''); }}>
            All
          </button>
          {tags.map((value) => (
            <button
              key={value}
              className={`tag-chip ${tag === value ? 'on' : ''}`}
              onClick={() => { setTag(value); void load(query, value); }}
            >
              {value}
            </button>
          ))}
        </div>
      ) : null}

      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading">
          <span className="spinner" /> Loading answers…
        </div>
      ) : answers.length ? (
        <div className="library-list">
          {answers.map((answer) => (
            <article className="library-card" key={answer.id}>
              <div className="library-question">{answer.question}</div>
              <div className="library-answer msg-text">{renderBody(answer.answer, [], `lib-${answer.id}`)}</div>
              <div className="library-meta">
                <span>#{answer.channelName}</span>
                {answer.approvedBy ? <span>approved by {answer.approvedBy}</span> : null}
                <span>{fmtRelative(answer.approvedAt)}</span>
                {answer.feedback ? (
                  <span>👍 {answer.feedback.helpful} · 👎 {answer.feedback.notHelpful}</span>
                ) : null}
              </div>
              <div className="library-footer">
                {answer.tags.map((value) => (
                  <span className="tag-chip" key={value}>{value}</span>
                ))}
                <button
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    onJump(answer.channelId, answer.questionMessageId);
                    onClose();
                  }}
                >
                  Open thread
                </button>
              </div>
              {answer.citations.length ? (
                <details className="library-sources">
                  <summary>{answer.citations.length} source{answer.citations.length === 1 ? '' : 's'}</summary>
                  <ul>
                    {answer.citations.map((citation) => (
                      <li key={citation.label}>
                        <span className="cite-chip">[{citation.label}]</span> {citation.title}
                        {citation.page ? <span className="cite-meta"> · page {citation.page}</span> : null}
                        {citation.start !== undefined && citation.start !== null ? (
                          <span className="cite-meta"> · @ {fmtClock(citation.start)}</span>
                        ) : null}
                        {citationHref(citation) ? (
                          <a href={citationHref(citation)!} target="_blank" rel="noreferrer noopener"> {t('answers.open')}</a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state small">
          <Icon name="book" size={26} />
          <p>{t('answers.empty')}</p>
        </div>
      )}
    </Modal>
  );
}
