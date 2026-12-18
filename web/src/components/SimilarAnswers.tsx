import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { fmtRelative, renderBody } from '../lib/format';
import { Icon } from './Icon';

interface SimilarAnswer {
  id: string;
  channelId: string;
  questionMessageId: string;
  question: string;
  answer: string;
  approvedAt: number;
}

/** Approved answers to questions like the one being typed. */
export function SimilarAnswers({
  channelId,
  text,
  onOpen,
}: {
  channelId: string;
  text: string;
  onOpen: (channelId: string, messageId: string) => void;
}) {
  const { t } = useI18n();
  const [answers, setAnswers] = useState<SimilarAnswer[]>([]);
  const [hidden, setHidden] = useState(false);
  const question = text.trim();
  const empty = question.length < 8;

  useEffect(() => {
    if (empty) {
      setAnswers([]);
      setHidden(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<{ answers: SimilarAnswer[] }>(`/channels/${channelId}/similar`, { body: { text: question.slice(0, 1000) } })
        .then((result) => {
          if (!cancelled) setAnswers(result.answers);
        })
        .catch(() => undefined);
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [channelId, question, empty]);

  if (empty || hidden || !answers.length) return null;
  return (
    <section className="similar-answers" aria-label={t('similar.title')}>
      <div className="similar-head">
        <strong>{t('similar.title')}</strong>
        <button className="icon-btn" onClick={() => setHidden(true)} title={t('similar.hide')}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {answers.map((answer) => (
        <details key={answer.id}>
          <summary>
            {answer.question} <span className="muted small">{fmtRelative(answer.approvedAt)}</span>
          </summary>
          <div className="msg-text">{renderBody(answer.answer, [], `similar-${answer.id}`)}</div>
          <button className="link-btn" onClick={() => onOpen(answer.channelId, answer.questionMessageId)}>
            {t('similar.open')}
          </button>
        </details>
      ))}
    </section>
  );
}
