import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { PracticeQuestion } from '../../lib/study';
import { Icon } from '../Icon';
import { LessonText } from './LessonText';

type Result = 'right' | 'wrong' | 'skipped';

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [out[index], out[other]] = [out[other]!, out[index]!];
  }
  return out;
}

/** Optional practice. Any question can be skipped, and leaving early costs nothing. */
export function Practice({
  questions,
  versionId,
  lessonTitle,
  onFinished,
  onLesson,
  onClose,
}: {
  questions: PracticeQuestion[];
  versionId: string;
  lessonTitle: (id: string) => string | undefined;
  onFinished: (correct: number) => void;
  onLesson: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const topRef = useRef<HTMLDivElement>(null);
  const question = questions[at];
  const options = useMemo(() => (question ? shuffled([question.answer, ...question.wrong]) : []), [question]);
  useEffect(() => topRef.current?.focus(), [at]);

  function forward(result: Result) {
    const next = [...results, result];
    setResults(next);
    setPicked(null);
    setAt(at + 1);
    if (at === questions.length - 1) onFinished(next.filter((entry) => entry === 'right').length);
  }

  if (!question) {
    const count = (result: Result) => results.filter((entry) => entry === result).length;
    const again = [...new Set(questions.flatMap((entry, index) => (results[index] !== 'right' && entry.lesson ? [entry.lesson] : [])))];
    return (
      <main className="main reader" id="main-content">
        <div className="reader-page">
          <div className="reader-column practice-result" tabIndex={-1} ref={topRef}>
            <h1>{t('practice.score', { right: count('right'), total: questions.length })}</h1>
            {count('skipped') ? <p>{t('practice.skippedCount', { count: count('skipped') })}</p> : null}
            {again.length ? (
              <>
                <h2>{t('practice.readAgain')}</h2>
                <ul>
                  {again.map((id) => (
                    <li key={id}>
                      <button className="link-btn" onClick={() => onLesson(id)} dir="auto">
                        {lessonTitle(id)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>{t('practice.allRight')}</p>
            )}
          </div>
        </div>
        <footer className="reader-foot">
          <div className="reader-actions">
            <button className="reader-btn go" onClick={onClose}>
              {t('study.backToStudy')}
            </button>
          </div>
        </footer>
      </main>
    );
  }

  const right = picked === question.answer;
  return (
    <main className="main reader" id="main-content">
      <header className="reader-head">
        <button className="icon-btn" onClick={onClose} aria-label={t('practice.leave')} title={t('practice.leave')}>
          <Icon name="close" size={20} />
        </button>
        <div className="reader-bar" aria-hidden="true">
          {questions.map((entry, index) => (
            <span key={entry.id} className={index <= at ? 'on' : ''} />
          ))}
        </div>
        <span className="reader-left">{t('practice.position', { at: at + 1, total: questions.length })}</span>
      </header>
      <div className="reader-page">
        <div className="reader-column" tabIndex={-1} ref={topRef} key={question.id}>
          <p className="reader-title">{t('practice.optional')}</p>
          <div className="practice-question">
            <LessonText text={question.question} versionId={versionId} />
          </div>
          <div className="practice-options">
            {options.map((option) => {
              const state = picked === null ? '' : option === question.answer ? 'right' : option === picked ? 'wrong' : 'rest';
              return (
                <button key={option} className={state} disabled={picked !== null} aria-pressed={option === picked} onClick={() => setPicked(option)} dir="auto">
                  <span>{option}</span>
                  {state === 'right' ? <Icon name="check" size={18} /> : state === 'wrong' ? <Icon name="close" size={18} /> : null}
                </button>
              );
            })}
          </div>
          <div aria-live="polite">
            {picked !== null ? (
              <div className="practice-why">
                <strong>{t(right ? 'practice.right' : 'practice.notQuite')}</strong>
                <LessonText text={question.why} versionId={versionId} />
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <footer className="reader-foot">
        <div className="reader-actions">
          {picked === null ? (
            <button className="reader-btn quiet practice-skip" onClick={() => forward('skipped')}>
              {t('practice.skip')}
            </button>
          ) : (
            <button className="reader-btn go" onClick={() => forward(right ? 'right' : 'wrong')}>
              {t(at === questions.length - 1 ? 'practice.seeResult' : 'study.next')}
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}
