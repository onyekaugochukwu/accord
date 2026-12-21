import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { fmtDateLabel, fmtTime } from '../../lib/format';
import { uploadPack, type LessonContent, type PackProblem, type StaffModule, type StaffVersion } from '../../lib/study';
import { Icon } from '../Icon';

const when = (at: number) => `${fmtDateLabel(at)}, ${fmtTime(at)}`;
const CHANGE = { added: 'New', changed: 'Changed', removed: 'Removed', moved: 'Moved' } as const;

function Problems({ problems }: { problems: PackProblem[] }) {
  return (
    <ul className="pack-problems">
      {problems.map((problem, index) => (
        <li key={index} className={problem.level}>
          <strong>{problem.level === 'error' ? 'Fix' : 'Check'}</strong>
          <span>
            <b>{problem.where}:</b> {problem.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Where staff check, preview, publish and undo lessons. Lessons are never part of Accord's own code. */
export function CoursePacks({
  isAdmin,
  onNotice,
  onPreview,
  onPreviewPage,
}: {
  isAdmin: boolean;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onPreview: (lessons: LessonContent[], first: number) => void;
  onPreviewPage: (title: string, body: string, versionId: string) => void;
}) {
  const [modules, setModules] = useState<StaffModule[] | null>(null);
  const [version, setVersion] = useState<StaffVersion | null>(null);
  const [rejected, setRejected] = useState<{ name: string; problems: PackProblem[] } | null>(null);
  const [real, setReal] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setModules((await api<{ modules: StaffModule[] }>('/study/staff/modules')).modules);
  }, []);
  const show = useCallback(async (id: string) => {
    setVersion((await api<{ version: StaffVersion }>(`/study/staff/versions/${id}`)).version);
    setReal(new Set());
    setRejected(null);
  }, []);

  // Coming back from a preview reopens the version that was being checked.
  useEffect(() => {
    void refresh().catch((err) => setError(errorMessage(err)));
    const open = sessionStorage.getItem('accord.pack.open');
    if (open) void show(open).catch(() => undefined);
    sessionStorage.removeItem('accord.pack.open');
  }, [refresh, show]);

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  const upload = (file: File) =>
    run('upload', async () => {
      const result = await uploadPack(file);
      if (!result.versionId) {
        setVersion(null);
        setRejected({ name: file.name, problems: result.problems });
        return;
      }
      await refresh();
      await show(result.versionId);
    });

  const publish = (target: StaffVersion) =>
    run('publish', async () => {
      const { warning } = await api<{ warning: string | null }>(`/study/staff/versions/${target.id}/publish`, {
        body: { reallyChanged: [...real] },
      });
      setVersion(null);
      await refresh();
      onNotice(warning ?? `${target.module.title} is live.`, warning ? 'warn' : 'success');
    });

  const undo = (module: StaffModule) => {
    const question = module.undoNumber
      ? `Go back to version ${module.undoNumber} of “${module.title}”? Students see it straight away.`
      : `Take “${module.title}” offline? Students keep their progress, but cannot open it until you publish again.`;
    if (!window.confirm(question)) return;
    void run('undo', async () => {
      const { warning } = await api<{ warning: string | null }>(`/study/staff/modules/${module.id}/undo`, { method: 'POST' });
      setVersion(null);
      await refresh();
      onNotice(warning ?? (module.undoNumber ? `Version ${module.undoNumber} is live again.` : `${module.title} is offline.`), warning ? 'warn' : 'success');
    });
  };

  const remove = (target: StaffVersion) => {
    if (!window.confirm(`Delete this draft of “${target.module.title}”? This cannot be undone.`)) return;
    void run('delete', async () => {
      await api(`/study/staff/versions/${target.id}`, { method: 'DELETE' });
      setVersion(null);
      await refresh();
    });
  };

  const preview = (target: StaffVersion, go: () => void) => {
    sessionStorage.setItem('accord.pack.open', target.id);
    go();
  };

  const canPublish = version && modules?.some((module) => module.versions.some((entry) => entry.id === version.id && entry.canPublish));
  const isDraft = version && modules?.some((module) => module.versions.some((entry) => entry.id === version.id && entry.state === 'draft'));
  const changed = version?.changes.lessons.filter((change) => change.kind === 'changed') ?? [];

  return (
    <div className="study-scroll">
      <div className="packs">
        <p className="muted">
          A course pack is a zip file with one module’s lessons. Uploading one never changes what students see: you check it, preview it, then publish.
        </p>
        {isAdmin ? (
          <div className="packs-upload">
            <input
              ref={fileRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }}
            />
            <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>
              {busy === 'upload' ? 'Checking…' : 'Upload a course pack'}
            </button>
          </div>
        ) : null}
        {error ? <div className="form-error">{error}</div> : null}

        {rejected ? (
          <section className="pack-card">
            <h2>{rejected.name} was not saved</h2>
            <p className="muted">Fix the points marked “Fix” and upload it again. Nothing has changed for students.</p>
            <Problems problems={rejected.problems} />
          </section>
        ) : null}

        {version ? (
          <section className="pack-card">
            <div className="pack-card-head">
              <h2>
                {version.module.number}. {version.module.title}, version {version.number}
              </h2>
              <button className="icon-btn" onClick={() => setVersion(null)} aria-label="Close" title="Close">
                <Icon name="close" size={16} />
              </button>
            </div>
            {version.warnings.length ? <Problems problems={version.warnings} /> : null}
            {version.isLive ? (
              <p className="muted">This is the live version.</p>
            ) : version.liveNumber ? (
              <>
                <h3>What changes compared with version {version.liveNumber}</h3>
                {version.changes.lessons.length || version.changes.other.length ? (
                  <ul className="pack-changes">
                    {version.changes.lessons.map((change) => (
                      <li key={change.id}>
                        <span className={`pack-kind ${change.kind}`}>{CHANGE[change.kind]}</span>
                        <span className="pack-change-text">
                          {change.title}
                          {change.details.length ? <small>{change.details.join(', ')}</small> : null}
                        </span>
                        {change.kind === 'changed' && canPublish && isAdmin ? (
                          <label className="pack-real">
                            <input
                              type="checkbox"
                              checked={real.has(change.id)}
                              onChange={() =>
                                setReal((current) => {
                                  const next = new Set(current);
                                  if (!next.delete(change.id)) next.add(change.id);
                                  return next;
                                })
                              }
                            />
                            Tell students who finished it
                          </label>
                        ) : null}
                      </li>
                    ))}
                    {version.changes.other.map((name) => (
                      <li key={name}>
                        <span className="pack-kind changed">Changed</span>
                        <span className="pack-change-text">{name}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Nothing. The two versions are the same.</p>
                )}
                {changed.length && canPublish ? (
                  <p className="muted small">
                    Leave the box empty for small fixes: finished lessons stay finished. Tick it for real changes: the lesson shows as “Updated”.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="muted">Nothing is live for this module yet, so all {version.lessons.length} lessons are new.</p>
            )}
            <h3>Preview</h3>
            <ol className="pack-lessons">
              {version.lessons.map((lesson, index) => (
                <li key={lesson.id}>
                  <button className="link-btn" onClick={() => preview(version, () => onPreview(version.lessons, index))}>
                    {lesson.title}
                  </button>{' '}
                  <span className="muted">{lesson.minutes} min</span>
                </li>
              ))}
            </ol>
            <div className="pack-actions">
              {version.caseStudy ? (
                <button className="btn btn-ghost btn-small" onClick={() => preview(version, () => onPreviewPage('Case study', version.caseStudy!, version.id))}>
                  Case study
                </button>
              ) : null}
              {version.discussion ? (
                <button className="btn btn-ghost btn-small" onClick={() => preview(version, () => onPreviewPage('Discussion', version.discussion!, version.id))}>
                  Discussion
                </button>
              ) : null}
              <a className="btn btn-ghost btn-small" href={`/api/study/staff/versions/${version.id}/download`} download>
                Download to edit
              </a>
              <span className="spacer" />
              {isDraft && isAdmin ? (
                <button className="btn btn-danger-ghost btn-small" disabled={Boolean(busy)} onClick={() => remove(version)}>
                  Delete draft
                </button>
              ) : null}
              {canPublish && isAdmin ? (
                <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => void publish(version)}>
                  {busy === 'publish' ? 'Publishing…' : 'Publish'}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {modules?.map((module) => (
          <section className="pack-card" key={module.id}>
            <div className="pack-card-head">
              <div>
                <h2>
                  {module.number}. {module.title}
                </h2>
                <p className="muted small">
                  {module.course.title} · {module.liveNumber ? `Version ${module.liveNumber} is live` : 'Not live'}
                </p>
              </div>
              {isAdmin && module.canUndo ? (
                <button className="btn btn-ghost btn-small" disabled={Boolean(busy)} onClick={() => undo(module)}>
                  {module.undoNumber ? `Undo: back to version ${module.undoNumber}` : 'Take offline'}
                </button>
              ) : null}
            </div>
            <ul className="pack-versions">
              {module.versions.map((entry) => (
                <li key={entry.id}>
                  <button className="link-btn" onClick={() => void run('open', () => show(entry.id))}>
                    Version {entry.number}
                  </button>
                  <span className={`pack-state ${entry.state}`}>{entry.state === 'live' ? 'Live' : entry.state === 'draft' ? 'Draft' : 'Earlier'}</span>
                  <span className="muted small">
                    {entry.lessons} {entry.lessons === 1 ? 'lesson' : 'lessons'} · {entry.publishedAt ? `published ${when(entry.publishedAt)}` : `uploaded ${when(entry.createdAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {modules && !modules.length && !rejected ? <p className="muted">No course packs yet.</p> : null}
      </div>
    </div>
  );
}
