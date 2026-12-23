import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import type { LessonContent, LessonSummary, PracticeQuestion, Session, StudyCourse, StudyModule } from '../../lib/study';
import { Icon } from '../Icon';
import { CoursePacks } from './CoursePacks';
import { LessonReader, type QueuedLesson } from './LessonReader';
import { Practice } from './Practice';
import './study.css';

const TIMES = [5, 10, 20, 40];
const TIME_KEY = 'accord.study.minutes';
const COURSE_KEY = 'accord.study.course';

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The choice is only kept until the page closes.
  }
}

type Screen =
  | { type: 'home' }
  | { type: 'reading'; queue: QueuedLesson[]; preview?: LessonContent[] }
  | { type: 'finished'; titles: string[]; practice: StudyModule | null }
  | { type: 'practice'; moduleId: string; versionId: string; questions: PracticeQuestion[]; preview?: LessonContent[] }
  | { type: 'packs' };

export default function StudyView({
  isAdmin,
  canReview,
  onToggleSidebar,
  onFocusChange,
  onAsk,
  onNotice,
}: {
  isAdmin: boolean;
  canReview: boolean;
  onToggleSidebar: () => void;
  /** Channels and unread counts are hidden while someone reads. */
  onFocusChange: (reading: boolean) => void;
  onAsk?: (lessonTitle: string) => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [courses, setCourses] = useState<StudyCourse[] | null>(null);
  const [courseId, setCourseId] = useState(() => remembered(COURSE_KEY));
  const [minutes, setMinutes] = useState(() => Number(remembered(TIME_KEY)) || 5);
  const [session, setSession] = useState<Session | null>(null);
  const [screen, setScreen] = useState<Screen>({ type: 'home' });
  const [error, setError] = useState('');

  const course = courses?.find((entry) => entry.id === courseId) ?? courses?.[0] ?? null;
  const lessons = useMemo(
    () => new Map((course?.modules ?? []).flatMap((module) => module.lessons.map((lesson) => [`${module.id}/${lesson.id}`, lesson]))),
    [course],
  );

  const refresh = useCallback(async () => {
    setError('');
    try {
      setCourses((await api<{ courses: StudyCourse[] }>('/study/courses')).courses);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  // Undoes a lesson opened by mistake: it goes back to "not started" and waits for its turn in course order.
  const removeFromPlan = useCallback(
    async (module: StudyModule, lesson: LessonSummary) => {
      try {
        await api(`/study/modules/${module.id}/lessons/${encodeURIComponent(lesson.id)}/progress`, { method: 'DELETE' });
        await refresh();
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [refresh],
  );

  useEffect(() => {
    if (screen.type === 'home') void refresh();
  }, [screen.type, refresh]);

  const reading = screen.type === 'reading' || screen.type === 'finished' || screen.type === 'practice';
  useEffect(() => {
    onFocusChange(reading);
    return () => onFocusChange(false);
  }, [reading, onFocusChange]);

  useEffect(() => {
    if (!course) return;
    let cancelled = false;
    api<Session>(`/study/courses/${course.id}/session?minutes=${minutes}`)
      .then((result) => {
        if (!cancelled) setSession(result);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [course, minutes]);

  function read(items: { moduleId: string; id: string; minutes: number }[]) {
    const queue = items.flatMap((item) => {
      const lesson = lessons.get(`${item.moduleId}/${item.id}`);
      return lesson ? [{ ...item, title: lesson.title }] : [];
    });
    if (queue.length) setScreen({ type: 'reading', queue });
  }

  async function practise(module: StudyModule) {
    try {
      const result = await api<{ versionId: string; questions: PracticeQuestion[] }>(`/study/modules/${module.id}/practice`);
      setScreen({ type: 'practice', moduleId: module.id, ...result });
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  /** Offered once, when a session finishes the last lesson of a module. */
  function practiceAfter(queue: QueuedLesson[]): StudyModule | null {
    const module = course?.modules.find((entry) => entry.id === queue.at(-1)?.moduleId);
    const read = new Set(queue.map((lesson) => `${lesson.moduleId}/${lesson.id}`));
    return module?.questions && module.lessons.every((lesson) => lesson.state === 'done' || read.has(`${module.id}/${lesson.id}`)) ? module : null;
  }

  if (screen.type === 'practice') {
    const { moduleId, preview } = screen;
    const title = (id: string) => preview?.find((lesson) => lesson.id === id)?.title ?? lessons.get(`${moduleId}/${id}`)?.title;
    return (
      <Practice
        questions={screen.questions}
        versionId={screen.versionId}
        lessonTitle={title}
        onClose={() => setScreen({ type: preview ? 'packs' : 'home' })}
        onFinished={(correct) => {
          if (!preview) void api(`/study/modules/${moduleId}/practice`, { body: { correct } }).catch(() => undefined);
        }}
        onLesson={(id) => {
          const lesson = preview?.find((entry) => entry.id === id) ?? lessons.get(`${moduleId}/${id}`);
          if (lesson) setScreen({ type: 'reading', preview, queue: [{ moduleId, id, title: lesson.title, minutes: lesson.minutes }] });
        }}
      />
    );
  }

  if (screen.type === 'reading') {
    const leave = () => setScreen(screen.preview ? { type: 'packs' } : { type: 'home' });
    return (
      <LessonReader
        queue={screen.queue}
        preview={screen.preview}
        onAsk={screen.preview ? undefined : onAsk}
        onClose={leave}
        onFinished={() =>
          screen.preview ? leave() : setScreen({ type: 'finished', titles: screen.queue.map((lesson) => lesson.title), practice: practiceAfter(screen.queue) })
        }
      />
    );
  }

  if (screen.type === 'finished') {
    return (
      <main className="main study-finished" id="main-content" tabIndex={-1}>
        <div>
          <h1>{t('study.doneTitle')}</h1>
          <p>{t('study.doneBody')}</p>
          <ul>
            {screen.titles.map((title) => (
              <li key={title} dir="auto">
                <Icon name="check" size={18} /> {title}
              </li>
            ))}
          </ul>
          <div className="study-finished-actions">
            <button className="reader-btn light" onClick={() => setScreen({ type: 'home' })}>
              {t('study.backToStudy')}
            </button>
            {screen.practice ? (
              <button className="reader-btn outline" onClick={() => void practise(screen.practice!)}>
                {t('practice.open', { count: screen.practice.questions })}
              </button>
            ) : null}
          </div>
        </div>
      </main>
    );
  }

  const header = (title: string, onBack?: () => void) => (
    <header className="chan-head">
      <button className="icon-btn mobile-menu" onClick={onToggleSidebar} title={t('nav.channels')}>
        <Icon name="list" size={18} />
      </button>
      <div className="chan-title">
        <span>{title}</span>
      </div>
      <div className="spacer" />
      {onBack ? (
        <button className="btn btn-ghost btn-small" onClick={onBack}>
          {t('study.backToStudy')}
        </button>
      ) : canReview ? (
        <button className="btn btn-ghost btn-small" onClick={() => setScreen({ type: 'packs' })}>
          Course packs
        </button>
      ) : null}
    </header>
  );

  if (screen.type === 'packs') {
    return (
      <main className="main" id="main-content" tabIndex={-1}>
        {header('Course packs', () => setScreen({ type: 'home' }))}
        <CoursePacks
          isAdmin={isAdmin}
          onNotice={onNotice}
          onPreview={(content, first) =>
            setScreen({
              type: 'reading',
              preview: content,
              queue: content.slice(first).map((lesson) => ({ moduleId: '', id: lesson.id, title: lesson.title, minutes: lesson.minutes })),
            })
          }
          onPreviewPractice={(content, questions, versionId) =>
            setScreen({ type: 'practice', moduleId: '', versionId, questions, preview: content })
          }
        />
      </main>
    );
  }

  const planned = session?.lessons.flatMap((item) => lessons.get(`${item.moduleId}/${item.id}`) ?? []) ?? [];
  return (
    <main className="main" id="main-content" tabIndex={-1}>
      {header(t('study.title'))}
      <div className="study-scroll">
        {error ? (
          <div className="empty-state">
            <p>{error}</p>
            <button className="btn btn-ghost" onClick={() => void refresh()}>
              {t('common.retry')}
            </button>
          </div>
        ) : !courses ? (
          <div className="empty-state">{t('common.loading')}</div>
        ) : !course ? (
          <div className="empty-state">
            <h2>{t('study.emptyTitle')}</h2>
            <p>{canReview ? 'Upload a course pack to add the first lessons.' : t('study.emptyBody')}</p>
            {canReview ? (
              <button className="btn btn-primary" onClick={() => setScreen({ type: 'packs' })}>
                Course packs
              </button>
            ) : null}
          </div>
        ) : (
          <div className="study-home">
            <section className="study-now">
              {courses.length > 1 ? (
                <select
                  aria-label={t('study.course')}
                  value={course.id}
                  onChange={(event) => {
                    setCourseId(event.target.value);
                    remember(COURSE_KEY, event.target.value);
                  }}
                >
                  {courses.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="study-course" dir="auto">{course.title}</p>
              )}
              <h1>{t('study.howLong')}</h1>
              <div className="study-times">
                {TIMES.map((time) => (
                  <button
                    key={time}
                    aria-pressed={time === minutes}
                    onClick={() => {
                      setMinutes(time);
                      remember(TIME_KEY, String(time));
                    }}
                  >
                    <strong>{time}</strong> {t('study.minutes')}
                  </button>
                ))}
              </div>
              {session && planned.length ? (
                <div className="study-plan">
                  <h2>{t(session.tooLong ? 'study.planLong' : 'study.plan', { count: session.total })}</h2>
                  {session.tooLong ? <p className="muted">{t('study.planLongHelp')}</p> : null}
                  <ol>
                    {planned.map((lesson) => (
                      <li key={lesson.id}>
                        <span dir="auto">{lesson.title}</span>
                        <span className="muted">{t('study.min', { count: lesson.minutesLeft })}</span>
                      </li>
                    ))}
                  </ol>
                  <button className="reader-btn go" onClick={() => read(session.lessons)}>
                    {t(planned[0]!.state === 'started' ? 'study.continue' : 'study.start')}
                  </button>
                </div>
              ) : session ? (
                <div className="study-plan">
                  <h2>{t('study.allDone')}</h2>
                  <p className="muted">{t('study.allDoneBody')}</p>
                </div>
              ) : null}
            </section>
            <aside className="study-modules">
              <h2>{t('study.whereYouAre')}</h2>
              {course.modules.map((module) => (
                <ModuleCard
                  key={module.id}
                  module={module}
                  startOpen={session?.lessons[0]?.moduleId === module.id || course.modules.length === 1}
                  onPractice={() => void practise(module)}
                  onRemove={(lesson) => void removeFromPlan(module, lesson)}
                  onOpen={(lesson) => read([{ moduleId: module.id, id: lesson.id, minutes: lesson.minutesLeft }])}
                />
              ))}
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}

function ModuleCard({
  module,
  startOpen,
  onOpen,
  onPractice,
  onRemove,
}: {
  module: StudyModule;
  startOpen: boolean;
  onOpen: (lesson: LessonSummary) => void;
  onPractice: () => void;
  onRemove: (lesson: LessonSummary) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<boolean | null>(null);
  const done = module.lessons.filter((lesson) => lesson.state === 'done').length;
  return (
    <details
      className="study-module"
      open={open ?? startOpen}
      onToggle={(event) => {
        if (event.currentTarget.open !== (open ?? startOpen)) setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        <span dir="auto">
          {module.number}. {module.title}
        </span>
        <span className="muted">{t('study.doneCount', { done, total: module.lessons.length })}</span>
      </summary>
      <div className="study-meter" aria-hidden="true">
        <span style={{ width: `${(done / module.lessons.length) * 100}%` }} />
      </div>
      <ul>
        {module.lessons.map((lesson) => (
          <li key={lesson.id}>
            <button onClick={() => onOpen(lesson)}>
              <span className={`study-mark ${lesson.state}`} aria-hidden="true">
                {lesson.state === 'done' ? <Icon name="check" size={13} /> : null}
              </span>
              <span className="study-lesson-title" dir="auto">
                {lesson.title}
              </span>
              <span className="muted">
                {lesson.state === 'new' ? t('study.min', { count: lesson.minutes }) : t(`study.state.${lesson.state}`)}
              </span>
            </button>
            {lesson.state === 'started' ? (
              <button type="button" className="study-unplan" onClick={() => onRemove(lesson)}>
                {t('study.removeFromPlan')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {module.questions ? (
        <button className="study-practice" onClick={onPractice}>
          <span>{t('practice.open', { count: module.questions })}</span>
          {module.practice ? <span className="muted">{t('practice.best', { best: module.practice.best, total: module.practice.total })}</span> : null}
        </button>
      ) : null}
    </details>
  );
}
