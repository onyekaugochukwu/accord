import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { getProviderConfig } from '../ai/providers.js';
import { db } from '../db.js';
import { env } from '../env.js';
import { filesDir, getStoredFile, markFileAttached, storedFilePath, storeFile, sweepStoredFiles, type StoredFileRow } from '../files.js';
import { createKbDocument, deleteKbDocument } from '../kb.js';
import { splitText } from '../search.js';
import { HttpError, newId, now, safeJson } from '../util.js';
import { lessonScreens, packFiles, readPack, type Pack, type PackLesson, type PackProblem } from './pack.js';
import { planSession, type LessonState } from './plan.js';
import { readZip, writeZip } from './zip.js';

/** Someone in the middle of a lesson keeps the version they opened, but not for ever. */
const KEEP_OPENED_VERSION_MS = 7 * 24 * 60 * 60_000;

interface ModuleRow {
  id: string;
  workspace_id: string;
  course_key: string;
  module_key: string;
  live_version_id: string | null;
  kb_document_id: string | null;
}

interface VersionRow {
  id: string;
  module_id: string;
  number: number;
  pack: string;
  warnings: string;
  created_by: string | null;
  created_at: number;
  published_at: number | null;
  replaced_version_id: string | null;
}

interface ProgressRow {
  module_id: string;
  lesson_key: string;
  version_id: string;
  version_number: number;
  status: 'started' | 'done';
  step: number;
  completed_at: number | null;
  updated_at: number;
}

function transaction<T>(work: () => T): T {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getModule(workspaceId: string, id: string): ModuleRow {
  const row = db.prepare('SELECT * FROM study_modules WHERE id=? AND workspace_id=?').get(id, workspaceId);
  if (!row) throw new HttpError(404, 'Module not found');
  return row as unknown as ModuleRow;
}

export function getVersion(workspaceId: string, id: string): VersionRow {
  const row = db
    .prepare('SELECT v.* FROM study_versions v JOIN study_modules m ON m.id=v.module_id WHERE v.id=? AND m.workspace_id=?')
    .get(id, workspaceId);
  if (!row) throw new HttpError(404, 'Version not found');
  return row as unknown as VersionRow;
}

const packOf = (version: VersionRow) => JSON.parse(version.pack) as Pack;

export function hasLiveLessons(workspaceId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM study_modules WHERE workspace_id=? AND live_version_id IS NOT NULL LIMIT 1').get(workspaceId),
  );
}

/* ---------------- staff: upload, compare, publish, undo ---------------- */

/** Checks an uploaded zip. It is saved as a draft only if it has no errors. */
export async function uploadPack(input: {
  workspaceId: string;
  userId: string;
  zip: Buffer;
}): Promise<{ versionId: string | null; problems: PackProblem[] }> {
  const { pack, assets, problems } = readPack(readZip(input.zip, env.maxUploadBytes * 4));
  if (!pack || problems.some((problem) => problem.level === 'error')) return { versionId: null, problems };

  const files: { path: string; fileId: string }[] = [];
  for (const asset of assets) {
    // A clip that did not change since the last version is not stored twice.
    const same = db
      .prepare("SELECT id FROM stored_files WHERE workspace_id=? AND purpose='study' AND sha256=? AND mime=?")
      .get(input.workspaceId, createHash('sha256').update(asset.data).digest('hex'), asset.mime) as { id: string } | undefined;
    const fileId =
      same?.id ??
      (
        await storeFile({
          workspaceId: input.workspaceId,
          uploaderId: input.userId,
          purpose: 'study',
          channelId: null,
          name: asset.path.split('/').pop()!,
          mime: asset.mime,
          declaredSize: asset.data.length,
          source: Readable.from([asset.data]),
        })
      ).id;
    files.push({ path: asset.path, fileId });
  }

  const versionId = newId();
  transaction(() => {
    db.prepare(
      `INSERT INTO study_modules (id,workspace_id,course_key,module_key,created_at) VALUES (?,?,?,?,?)
       ON CONFLICT(workspace_id,course_key,module_key) DO NOTHING`,
    ).run(newId(), input.workspaceId, pack.course.id, pack.module.id, now());
    const { id: moduleId } = db
      .prepare('SELECT id FROM study_modules WHERE workspace_id=? AND course_key=? AND module_key=?')
      .get(input.workspaceId, pack.course.id, pack.module.id) as { id: string };
    db.prepare(
      `INSERT INTO study_versions (id,module_id,number,pack,warnings,created_by,created_at)
       SELECT ?,?,COALESCE(MAX(number),0)+1,?,?,?,? FROM study_versions WHERE module_id=?`,
    ).run(versionId, moduleId, JSON.stringify(pack), JSON.stringify(problems), input.userId, now(), moduleId);
    const addAsset = db.prepare('INSERT INTO study_assets (version_id,path,file_id) VALUES (?,?,?)');
    for (const file of files) {
      addAsset.run(versionId, file.path, file.fileId);
      markFileAttached(file.fileId);
    }
  });
  return { versionId, problems };
}

export interface LessonChange {
  id: string;
  title: string;
  kind: 'added' | 'changed' | 'removed' | 'moved';
  /** What is different, in words that staff can check at a glance. */
  details: string[];
}

function assetIds(versionId: string): Map<string, string> {
  const rows = db.prepare('SELECT path, file_id FROM study_assets WHERE version_id=?').all(versionId) as {
    path: string;
    file_id: string;
  }[];
  return new Map(rows.map((row) => [row.path, row.file_id]));
}

function compare(next: VersionRow, live: VersionRow | null): { lessons: LessonChange[]; other: string[] } {
  const after = packOf(next);
  const before = live ? packOf(live) : null;
  const afterFiles = assetIds(next.id);
  const beforeFiles = live ? assetIds(live.id) : new Map<string, string>();
  // The files behind the paths are compared, because a new clip can have the old clip's name.
  const pictures = (body: string, files: Map<string, string>) =>
    [...body.matchAll(/!\[[^\]\n]*\]\(([^)\s]+)\)/g)].map((match) => files.get(match[1]!)).join();
  const media = (lesson: PackLesson, files: Map<string, string>) =>
    [lesson.video, lesson.captions, lesson.poster].map((path) => (path ? files.get(path) : '')).join();

  const old = new Map((before?.lessons ?? []).map((lesson, index) => [lesson.id, { lesson, index }]));
  const kept = after.lessons.filter((lesson) => old.has(lesson.id)).map((lesson) => lesson.id);
  const keptBefore = (before?.lessons ?? []).filter((lesson) => kept.includes(lesson.id)).map((lesson) => lesson.id);
  const lessons: LessonChange[] = [];
  for (const lesson of after.lessons) {
    const was = old.get(lesson.id)?.lesson;
    if (!was) {
      lessons.push({ id: lesson.id, title: lesson.title, kind: 'added', details: [] });
      continue;
    }
    const details: string[] = [];
    if (was.body !== lesson.body) details.push('text');
    if (pictures(was.body, beforeFiles) !== pictures(lesson.body, afterFiles)) details.push('pictures');
    if (media(was, beforeFiles) !== media(lesson, afterFiles)) details.push('clip');
    if (was.title !== lesson.title) details.push(`title (was “${was.title}”)`);
    if (was.minutes !== lesson.minutes) details.push(`minutes (was ${was.minutes})`);
    if (was.requires.join() !== lesson.requires.join()) details.push('lessons to do first');
    if (was.source !== lesson.source) details.push('source');
    if (details.length) lessons.push({ id: lesson.id, title: lesson.title, kind: 'changed', details });
    else if (kept.indexOf(lesson.id) !== keptBefore.indexOf(lesson.id)) {
      lessons.push({ id: lesson.id, title: lesson.title, kind: 'moved', details: [] });
    }
  }
  for (const [id, { lesson }] of old) {
    if (!after.lessons.some((entry) => entry.id === id)) lessons.push({ id, title: lesson.title, kind: 'removed', details: [] });
  }
  const other: string[] = [];
  if (before) {
    if (before.course.title !== after.course.title) other.push('Course title');
    if (before.module.title !== after.module.title || before.module.number !== after.module.number) other.push('Module title or number');
    if (JSON.stringify(before.quiz ?? []) !== JSON.stringify(after.quiz ?? [])) other.push('Practice questions');
    if (JSON.stringify(before.reference) !== JSON.stringify(after.reference)) other.push('Reference text for the AI');
  }
  return { lessons, other };
}

export function staffModules(workspaceId: string) {
  const modules = db.prepare('SELECT * FROM study_modules WHERE workspace_id=?').all(workspaceId) as unknown as ModuleRow[];
  return modules
    .map((module) => {
      const versions = db
        .prepare('SELECT * FROM study_versions WHERE module_id=? ORDER BY number DESC')
        .all(module.id) as unknown as VersionRow[];
      const live = versions.find((version) => version.id === module.live_version_id) ?? null;
      const shown = packOf(live ?? versions[0]!);
      return {
        id: module.id,
        course: shown.course,
        number: shown.module.number,
        title: shown.module.title,
        liveNumber: live?.number ?? null,
        canUndo: Boolean(live),
        undoNumber: versions.find((version) => version.id === live?.replaced_version_id)?.number ?? null,
        versions: versions.map((version) => ({
          id: version.id,
          number: version.number,
          state: version.id === live?.id ? 'live' : version.published_at ? 'old' : 'draft',
          // Going back is done with undo, so that only newer versions can be published.
          canPublish: version.number > (live?.number ?? 0),
          lessons: packOf(version).lessons.length,
          createdAt: version.created_at,
          publishedAt: version.published_at,
        })),
      };
    })
    .sort((a, b) => a.course.title.localeCompare(b.course.title) || a.number - b.number || a.title.localeCompare(b.title));
}

export function staffVersion(workspaceId: string, versionId: string) {
  const version = getVersion(workspaceId, versionId);
  const module = getModule(workspaceId, version.module_id);
  const live = module.live_version_id ? getVersion(workspaceId, module.live_version_id) : null;
  const pack = packOf(version);
  return {
    id: version.id,
    number: version.number,
    course: pack.course,
    module: pack.module,
    isLive: live?.id === version.id,
    liveNumber: live?.number ?? null,
    warnings: safeJson<PackProblem[]>(version.warnings, []),
    changes: compare(version, live),
    lessons: pack.lessons.map((lesson) => lessonView(version, lesson)),
    quiz: pack.quiz ?? [],
  };
}

export async function publishVersion(
  workspaceId: string,
  versionId: string,
  reallyChanged: string[],
): Promise<{ warning: string | null }> {
  const version = getVersion(workspaceId, versionId);
  const module = getModule(workspaceId, version.module_id);
  const live = module.live_version_id ? getVersion(workspaceId, module.live_version_id) : null;
  if (live && version.number <= live.number) throw new HttpError(409, 'A newer version is already live. Use Undo to go back');
  const changed = new Set(compare(version, live).lessons.filter((lesson) => lesson.kind === 'changed').map((lesson) => lesson.id));
  transaction(() => {
    db.prepare('UPDATE study_versions SET published_at=?, replaced_version_id=? WHERE id=?').run(now(), live?.id ?? null, version.id);
    db.prepare('UPDATE study_modules SET live_version_id=? WHERE id=?').run(version.id, module.id);
    db.prepare('DELETE FROM study_revisions WHERE version_id=?').run(version.id);
    const revise = db.prepare('INSERT OR IGNORE INTO study_revisions (version_id,module_id,lesson_key) VALUES (?,?,?)');
    for (const id of reallyChanged) if (changed.has(id)) revise.run(version.id, module.id, id);
  });
  return { warning: await refreshSearch(workspaceId, module.id) };
}

/** Goes back to the version before the live one, or takes the module offline if there was none. */
export async function undoPublish(workspaceId: string, moduleId: string): Promise<{ warning: string | null }> {
  const module = getModule(workspaceId, moduleId);
  if (!module.live_version_id) throw new HttpError(409, 'This module is not live');
  const live = getVersion(workspaceId, module.live_version_id);
  transaction(() => {
    db.prepare('UPDATE study_modules SET live_version_id=? WHERE id=?').run(live.replaced_version_id, module.id);
    // Nobody should be told about a change that was taken back.
    db.prepare('DELETE FROM study_revisions WHERE version_id=?').run(live.id);
  });
  return { warning: await refreshSearch(workspaceId, module.id) };
}

export function deleteDraft(workspaceId: string, versionId: string): void {
  const version = getVersion(workspaceId, versionId);
  if (version.published_at) throw new HttpError(409, 'Only versions that were never published can be deleted');
  transaction(() => {
    db.prepare('DELETE FROM study_versions WHERE id=?').run(version.id);
    db.prepare(
      'DELETE FROM study_modules WHERE id=? AND NOT EXISTS (SELECT 1 FROM study_versions v WHERE v.module_id=study_modules.id)',
    ).run(version.module_id);
  });
  sweepStoredFiles();
}

export function versionZip(workspaceId: string, versionId: string): { name: string; zip: Buffer } {
  const version = getVersion(workspaceId, versionId);
  const pack = packOf(version);
  const files = packFiles(pack).map(([path, text]): [string, Buffer] => [path, Buffer.from(text)]);
  for (const [path, fileId] of assetIds(version.id)) {
    try {
      files.push([path, readFileSync(join(filesDir, storedFilePath(fileId)))]);
    } catch {
      throw new HttpError(404, `${path} is missing from the server`);
    }
  }
  return { name: `${pack.course.id}-${pack.module.id}-v${version.number}.zip`, zip: writeZip(files) };
}

/**
 * Puts the live lessons into the knowledge base in place of the old ones, so that search and the AI
 * agree with what people read. The lessons are already live if this fails, so it only warns.
 * Practice questions stay out, or the AI would quote their answers.
 */
async function refreshSearch(workspaceId: string, moduleId: string): Promise<string | null> {
  const liveId = getModule(workspaceId, moduleId).live_version_id;
  let documentId: string | null = null;
  let warning: string | null = null;
  try {
    if (liveId) {
      const pack = packOf(getVersion(workspaceId, liveId));
      const plain = (text: string) =>
        text
          .replace(/!\[([^\]\n]*)\]\([^)\s]+\)/g, '$1')
          .replace(/^(-{3,}|```\w*)\s*$/gm, '')
          .replace(/\n{3,}/g, '\n\n');
      const chunks = [
        ...pack.lessons.flatMap((lesson) => splitText(plain(lesson.body)).map((text) => ({ text: `${lesson.title}\n${text}` }))),
        ...pack.reference.flatMap((entry) => splitText(plain(entry.text)).map((text) => ({ text }))),
      ];
      const saved = await createKbDocument(
        {
          workspaceId,
          createdBy: getVersion(workspaceId, liveId).created_by ?? '',
          title: `${pack.course.title}: ${pack.module.title}`,
          sourceType: 'lesson',
          tags: [pack.course.id, pack.module.id],
          chunks,
        },
        getProviderConfig(workspaceId, 'embedding'),
      );
      documentId = saved.id;
      if (saved.warning?.includes('failed')) warning = saved.warning;
    }
  } catch (error) {
    warning = `The lessons are live, but the AI could not be given them: ${(error as Error).message}`;
  }
  // Someone may have published again while this one was being indexed. Their text wins.
  const current = getModule(workspaceId, moduleId);
  if (current.live_version_id !== liveId) {
    if (documentId) deleteKbDocument(workspaceId, documentId);
    return null;
  }
  db.prepare('UPDATE study_modules SET kb_document_id=? WHERE id=?').run(documentId, moduleId);
  if (current.kb_document_id) deleteKbDocument(workspaceId, current.kb_document_id);
  return warning;
}

/* ---------------- students: lessons, progress, sessions ---------------- */

function lessonView(version: VersionRow, lesson: PackLesson) {
  const url = (path: string | null) =>
    path ? `/api/study/assets/${version.id}?path=${encodeURIComponent(path)}` : null;
  return {
    id: lesson.id,
    title: lesson.title,
    minutes: lesson.minutes,
    requires: lesson.requires,
    source: lesson.source,
    versionId: version.id,
    screens: lessonScreens(lesson.body),
    video: url(lesson.video),
    captions: url(lesson.captions),
    poster: url(lesson.poster),
  };
}

function progressOf(userId: string): Map<string, ProgressRow> {
  const rows = db
    .prepare(
      `SELECT p.*, v.number AS version_number FROM study_progress p JOIN study_versions v ON v.id=p.version_id WHERE p.user_id=?`,
    )
    .all(userId) as unknown as ProgressRow[];
  return new Map(rows.map((row) => [`${row.module_id}/${row.lesson_key}`, row]));
}

function stateOf(row: ProgressRow | undefined, revisedIn: number | undefined): LessonState {
  if (!row) return 'new';
  if (row.status === 'started') return 'started';
  return revisedIn !== undefined && revisedIn > row.version_number ? 'updated' : 'done';
}

function revisedIn(moduleId: string): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT r.lesson_key, MAX(v.number) AS number FROM study_revisions r JOIN study_versions v ON v.id=r.version_id
       WHERE r.module_id=? GROUP BY r.lesson_key`,
    )
    .all(moduleId) as { lesson_key: string; number: number }[];
  return new Map(rows.map((row) => [row.lesson_key, row.number]));
}

export function courseOverview(workspaceId: string, userId: string) {
  const rows = db
    .prepare('SELECT * FROM study_modules WHERE workspace_id=? AND live_version_id IS NOT NULL')
    .all(workspaceId) as unknown as ModuleRow[];
  const progress = progressOf(userId);
  const practice = new Map(
    (db.prepare('SELECT module_id, best, total FROM study_practice WHERE user_id=?').all(userId) as { module_id: string; best: number; total: number }[]).map(
      (row) => [row.module_id, { best: row.best, total: row.total }],
    ),
  );
  const modules = rows
    .map((module) => {
      const pack = packOf(getVersion(workspaceId, module.live_version_id!));
      const revised = revisedIn(module.id);
      return {
        id: module.id,
        course: pack.course,
        number: pack.module.number,
        title: pack.module.title,
        questions: pack.quiz?.length ?? 0,
        practice: practice.get(module.id) ?? null,
        lessons: pack.lessons.map((lesson) => {
          const row = progress.get(`${module.id}/${lesson.id}`);
          const state = stateOf(row, revised.get(lesson.id));
          const screens = lessonScreens(lesson.body).length + (lesson.video ? 1 : 0);
          const read = state === 'started' ? Math.min(row!.step, screens) / screens : 0;
          return {
            id: lesson.id,
            title: lesson.title,
            minutes: lesson.minutes,
            minutesLeft: Math.max(1, Math.ceil(lesson.minutes * (1 - read))),
            requires: lesson.requires,
            source: lesson.source,
            video: Boolean(lesson.video),
            state,
            finishedBefore: Boolean(row?.completed_at),
          };
        }),
      };
    })
    .sort((a, b) => a.number - b.number || a.title.localeCompare(b.title));
  const courses = new Map<string, { id: string; title: string; modules: typeof modules }>();
  for (const module of modules) {
    const course = courses.get(module.course.id) ?? { ...module.course, modules: [] };
    course.modules.push(module);
    courses.set(module.course.id, course);
  }
  return [...courses.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function sessionFor(workspaceId: string, userId: string, courseId: string, minutes: number) {
  const course = courseOverview(workspaceId, userId).find((entry) => entry.id === courseId);
  if (!course) throw new HttpError(404, 'Course not found');
  const plan = planSession(
    course.modules.flatMap((module) =>
      module.lessons.map((lesson) => ({ ...lesson, moduleId: module.id, minutes: lesson.minutesLeft })),
    ),
    minutes,
  );
  return { ...plan, total: plan.lessons.reduce((sum, lesson) => sum + lesson.minutes, 0) };
}

function liveVersion(workspaceId: string, moduleId: string): VersionRow {
  const module = getModule(workspaceId, moduleId);
  if (!module.live_version_id) throw new HttpError(404, 'This module is not available right now');
  return getVersion(workspaceId, module.live_version_id);
}

function saveProgress(userId: string, version: VersionRow, lessonId: string, step: number, done: boolean): void {
  db.prepare(
    `INSERT INTO study_progress (user_id,module_id,lesson_key,version_id,status,step,completed_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id,module_id,lesson_key) DO UPDATE SET version_id=excluded.version_id, status=excluded.status,
       step=excluded.step, completed_at=COALESCE(excluded.completed_at, completed_at), updated_at=excluded.updated_at`,
  ).run(userId, version.module_id, lessonId, version.id, done ? 'done' : 'started', step, done ? now() : null, now());
}

/** Opens a lesson where the person left it. Reading a finished lesson again does not unfinish it. */
export function openLesson(workspaceId: string, userId: string, moduleId: string, lessonId: string) {
  let version = liveVersion(workspaceId, moduleId);
  const row = progressOf(userId).get(`${moduleId}/${lessonId}`);
  const state = stateOf(row, revisedIn(moduleId).get(lessonId));
  let step = 0;
  if (row && state === 'started') {
    // A version that was taken back with undo has a higher number than the live one, so it is not kept.
    if (row.version_id !== version.id && row.version_number < version.number && now() - row.updated_at < KEEP_OPENED_VERSION_MS) {
      version = getVersion(workspaceId, row.version_id);
    }
    if (row.version_id === version.id) step = row.step;
  }
  const lesson = packOf(version).lessons.find((entry) => entry.id === lessonId);
  if (!lesson) throw new HttpError(404, 'This lesson is no longer part of the module');
  if (state !== 'done') saveProgress(userId, version, lessonId, step, false);
  return { ...lessonView(version, lesson), moduleId, step, finished: state === 'done' };
}

export function recordProgress(
  workspaceId: string,
  userId: string,
  moduleId: string,
  lessonId: string,
  input: { versionId: string; step: number; done: boolean },
): void {
  const version = getVersion(workspaceId, input.versionId);
  if (version.module_id !== moduleId || !version.published_at || !packOf(version).lessons.some((lesson) => lesson.id === lessonId)) {
    throw new HttpError(404, 'Lesson not found');
  }
  const row = progressOf(userId).get(`${moduleId}/${lessonId}`);
  if (!input.done && row?.status === 'done') return;
  saveProgress(userId, version, lessonId, input.step, input.done);
}

export function practiceQuestions(workspaceId: string, moduleId: string) {
  const version = liveVersion(workspaceId, moduleId);
  const questions = packOf(version).quiz ?? [];
  if (!questions.length) throw new HttpError(404, 'This module has no practice questions');
  return { versionId: version.id, questions };
}

/** Keeps the best score. It is only for the student: nothing is locked or unlocked by it. */
export function savePractice(workspaceId: string, userId: string, moduleId: string, correct: number): void {
  const total = practiceQuestions(workspaceId, moduleId).questions.length;
  if (correct > total) throw new HttpError(400, 'Invalid result');
  db.prepare(
    `INSERT INTO study_practice (user_id,module_id,best,total,updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id,module_id) DO UPDATE SET updated_at=excluded.updated_at,
       best=CASE WHEN total=excluded.total THEN MAX(best,excluded.best) ELSE excluded.best END, total=excluded.total`,
  ).run(userId, moduleId, correct, total, now());
}

/** Students can open files of any version that was published, since they may still be reading an older one. */
export function studyFile(user: { workspaceId: string; canReview: boolean }, versionId: string, path: string): StoredFileRow {
  const version = getVersion(user.workspaceId, versionId);
  const fileId = assetIds(version.id).get(path);
  const file = fileId && (version.published_at || user.canReview) ? getStoredFile(fileId) : undefined;
  if (!file) throw new HttpError(404, 'File not found');
  return file;
}

/**
 * Takes a started lesson out of the person's plan (for one opened by mistake): its progress is forgotten,
 * so it waits for its turn in course order again. Finished lessons are never reset this way.
 */
export function resetLesson(workspaceId: string, userId: string, moduleId: string, lessonId: string): boolean {
  const result = db
    .prepare(
      `DELETE FROM study_progress WHERE user_id=? AND module_id=? AND lesson_key=? AND status='started'
         AND module_id IN (SELECT id FROM study_modules WHERE workspace_id=?)`,
    )
    .run(userId, moduleId, lessonId, workspaceId);
  return Number(result.changes) > 0;
}
