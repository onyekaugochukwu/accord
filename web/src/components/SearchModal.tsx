import { useEffect, useState } from 'react';
import type { SearchAnswerResult, SearchMessageResult } from '../types';
import { api, errorMessage } from '../lib/api';
import { fmtRelative } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

export function SearchModal({
  initialQuery,
  onClose,
  onJump,
  onOpenChannel,
}: {
  initialQuery: string;
  onClose: () => void;
  onJump: (channelId: string, messageId: string) => void;
  onOpenChannel: (channelId: string) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<'messages' | 'answers'>('messages');
  const [messages, setMessages] = useState<SearchMessageResult[]>([]);
  const [answers, setAnswers] = useState<SearchAnswerResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);

  async function run(event?: React.FormEvent) {
    event?.preventDefault();
    const term = query.trim();
    if (term.length < 2) return;
    setLoading(true);
    setError('');
    try {
      const result = await api<{ messages: SearchMessageResult[]; answers: SearchAnswerResult[] }>(
        `/search?q=${encodeURIComponent(term)}`,
      );
      setMessages(result.messages);
      setAnswers(result.answers);
      setSearched(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialQuery.trim().length >= 2) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal
      title={t('search.title')}
      subtitle={t('search.subtitle')}
      onClose={onClose}
      size="lg"
    >
      <form className="search-form" onSubmit={run}>
        <Icon name="search" size={17} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('search.placeholder')}
          autoFocus
        />
        <button className="btn btn-primary btn-small" disabled={loading || query.trim().length < 2}>
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      <div className="modal-tabs">
        <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>
          Messages {searched ? `(${messages.length})` : ''}
        </button>
        <button className={tab === 'answers' ? 'on' : ''} onClick={() => setTab('answers')}>
          Approved answers {searched ? `(${answers.length})` : ''}
        </button>
      </div>

      {error ? <div className="form-error">{error}</div> : null}
      {loading ? (
        <div className="messages-loading">
          <span className="spinner" /> Searching…
        </div>
      ) : !searched ? (
        <div className="empty-state small">
          <Icon name="search" size={26} />
          <p>{t('search.minChars')}</p>
        </div>
      ) : tab === 'messages' ? (
        messages.length ? (
          <div className="search-results">
            {messages.map((result) => (
              <button
                className="search-result"
                key={result.id}
                onClick={() => {
                  if (result.threadId) onJump(result.channelId, result.jumpMessageId);
                  else onOpenChannel(result.channelId);
                  onClose();
                }}
              >
                <div className="search-result-head">
                  <strong>{result.authorName}</strong>
                  <span className="muted">
                    #{result.channelName} · {fmtRelative(result.createdAt)}
                  </span>
                </div>
                <div className="search-result-body">{result.snippet}</div>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-state small">
            <p>{t('search.noMessages')}</p>
          </div>
        )
      ) : answers.length ? (
        <div className="search-results">
          {answers.map((answer) => (
            <button
              className="search-result"
              key={answer.id}
              onClick={() => {
                onJump(answer.channelId, answer.questionMessageId);
                onClose();
              }}
            >
              <div className="search-result-head">
                <strong>{answer.question}</strong>
                <span className="muted">#{answer.channelName}</span>
              </div>
              <div className="search-result-body">{answer.answer}</div>
            </button>
          ))}
        </div>
      ) : (
        <div className="empty-state small">
          <p>{t('search.noAnswers')}</p>
        </div>
      )}
    </Modal>
  );
}
