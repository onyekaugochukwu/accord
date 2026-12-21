import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { safeUrl } from '../lib/format';
import { fmtClock } from '../lib/text';
import type { Message } from '../types';
import { Icon } from './Icon';

interface Passage {
  id: number;
  title: string;
  text: string;
  url: string | null;
  page?: number;
  start?: number;
}

/** Course material that matches an open question, to read while staff check the answer. */
export function CoursePassages({ message }: { message: Message }) {
  const { t } = useI18n();
  const [passages, setPassages] = useState<Passage[]>([]);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    let cancelled = false;
    setPassages([]);
    api<{ passages: Passage[] }>(`/channels/${message.channelId}/passages/${message.id}`)
      .then((result) => {
        if (!cancelled) setPassages(result.passages);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [message.channelId, message.id, message.body]);

  // Under a question that was just asked, this appears below the visible part of the channel.
  useEffect(() => {
    if (passages.length && Date.now() - message.createdAt < 30_000) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [passages, message.createdAt]);

  if (!passages.length) return null;
  return (
    <section className="course-passages" aria-label={t('passages.title')} ref={ref}>
      <div className="course-passages-head">
        <Icon name="book" size={14} />
        <strong>{t('passages.title')}</strong>
        <span className="not-reviewed">{t('passages.notReviewed')}</span>
      </div>
      <p className="muted small">{t('passages.help')}</p>
      {passages.map((passage, index) => {
        const href = safeUrl(passage.url);
        return (
          <details key={passage.id} open={index === 0}>
            <summary>
              {passage.title}
              {passage.page ? <span className="cite-meta"> · {t('passages.page', { page: passage.page })}</span> : null}
              {passage.start != null ? <span className="cite-meta"> · {fmtClock(passage.start)}</span> : null}
            </summary>
            <blockquote dir="auto">{passage.text}</blockquote>
            {href ? (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {t('passages.open')}
              </a>
            ) : null}
          </details>
        );
      })}
    </section>
  );
}
