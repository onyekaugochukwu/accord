import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import type { LessonContent, OpenLesson } from '../../lib/study';
import { Icon } from '../Icon';
import { LessonText } from './LessonText';

export interface QueuedLesson {
  moduleId: string;
  id: string;
  title: string;
  minutes: number;
}

const screenCount = (lesson: LessonContent) => lesson.screens.length + (lesson.video ? 1 : 0);

/** One idea on the screen at a time. The place is saved after every screen. */
export function LessonReader({
  queue,
  preview,
  onAsk,
  onClose,
  onFinished,
}: {
  queue: QueuedLesson[];
  /** Lessons of an unpublished version, for staff. Nothing is saved. */
  preview?: LessonContent[];
  onAsk?: (lessonTitle: string) => void;
  onClose: () => void;
  onFinished: () => void;
}) {
  const { t } = useI18n();
  const [at, setAt] = useState(0);
  const [lesson, setLesson] = useState<OpenLesson | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  const current = queue[at]!;

  const load = useCallback(async () => {
    setError('');
    setLesson(null);
    try {
      const found = preview?.find((entry) => entry.id === current.id);
      const opened = found
        ? { ...found, moduleId: current.moduleId, step: 0, finished: false }
        : (await api<{ lesson: OpenLesson }>(`/study/modules/${current.moduleId}/lessons/${current.id}/open`, { method: 'POST' })).lesson;
      setLesson(opened);
      setStep(Math.min(opened.step, screenCount(opened) - 1));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [current.id, current.moduleId, preview]);

  useEffect(() => void load(), [load]);

  // A new screen starts at the top, also for people who use a screen reader or keyboard.
  useEffect(() => topRef.current?.focus(), [step, lesson]);

  const save = (next: number, done: boolean) =>
    preview
      ? Promise.resolve()
      : api(`/study/modules/${current.moduleId}/lessons/${current.id}/progress`, {
          method: 'PUT',
          body: { versionId: lesson!.versionId, step: next, done },
        });

  async function forward() {
    if (!lesson || busy) return;
    setError('');
    if (step < screenCount(lesson) - 1) {
      setStep(step + 1);
      // The next screen is already here, so reading goes on even if this one cannot be saved.
      void save(step + 1, false).catch(() => setError(t('study.notSaved')));
      return;
    }
    setBusy(true);
    try {
      await save(step, true);
      if (at < queue.length - 1) setAt(at + 1);
      else onFinished();
    } catch {
      setError(t('study.notSaved'));
    } finally {
      setBusy(false);
    }
  }

  function back() {
    if (step > 0) setStep(step - 1);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest('video, input, textarea, button, a, .lesson-table, .lesson-math')) return;
      if (event.key === 'ArrowRight') void forward();
      else if (event.key === 'ArrowLeft') back();
      else if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const count = lesson ? screenCount(lesson) : 1;
  const last = step === count - 1;
  const showVideo = Boolean(lesson?.video) && step === 0;
  const text = lesson?.screens[step - (lesson.video ? 1 : 0)];
  const minutesLeft = Math.max(
    1,
    Math.ceil(current.minutes * (1 - step / count)) + queue.slice(at + 1).reduce((sum, entry) => sum + entry.minutes, 0),
  );
  const next = queue[at + 1];

  return (
    <main className="main reader" id="main-content">
      <header className="reader-head">
        <button className="icon-btn" onClick={onClose} aria-label={t('study.stop')} title={t('study.stop')}>
          <Icon name="close" size={20} />
        </button>
        <div
          className="reader-bar"
          role="progressbar"
          aria-label={t('study.progress')}
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={step + 1}
        >
          {Array.from({ length: count }, (_, index) => (
            <span key={index} className={index <= step ? 'on' : ''} />
          ))}
        </div>
        <span className="reader-left">{preview ? 'Preview' : t('study.minLeft', { count: minutesLeft })}</span>
      </header>
      <div className="reader-page">
        <div className="reader-column" tabIndex={-1} ref={topRef} key={`${current.id}-${step}`}>
          {lesson ? (
            <>
              {step === 0 ? <h1 dir="auto">{lesson.title}</h1> : <p className="reader-title" dir="auto">{lesson.title}</p>}
              {showVideo ? (
                <video controls playsInline preload="metadata" src={lesson.video!} poster={lesson.poster ?? undefined}>
                  {lesson.captions ? <track kind="captions" src={lesson.captions} default /> : null}
                </video>
              ) : null}
              {!showVideo && text ? <LessonText text={text} versionId={lesson.versionId} /> : null}
              {last && lesson.source ? <p className="reader-source">{t('study.source', { source: lesson.source })}</p> : null}
            </>
          ) : error ? (
            <div className="reader-failed">
              <p>{error}</p>
              <button className="btn btn-ghost" onClick={() => void load()}>
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <p className="muted">{t('common.loading')}</p>
          )}
        </div>
      </div>
      {lesson ? (
        <footer className="reader-foot">
          {error ? <p className="reader-error" role="alert">{error}</p> : null}
          <div className="reader-actions">
            <button className="reader-btn quiet" onClick={back} disabled={step === 0}>
              {t('study.back')}
            </button>
            {onAsk ? (
              <button className="reader-btn quiet" onClick={() => onAsk(lesson.title)}>
                {t('study.lost')}
              </button>
            ) : null}
            <button className="reader-btn go" onClick={() => void forward()} disabled={busy}>
              {last ? (next ? t('study.nextLesson') : t('study.finish')) : t('study.next')}
            </button>
          </div>
        </footer>
      ) : null}
    </main>
  );
}
