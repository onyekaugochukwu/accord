import { extname, posix } from 'node:path';
import { z } from 'zod';

/**
 * What a course pack holds once it has been read and checked. See docs/course-packs.md.
 * Assessed work (case studies, discussions, official test questions) has no place in a pack on purpose.
 */
export interface PackLesson {
  id: string;
  title: string;
  minutes: number;
  requires: string[];
  source: string;
  body: string;
  video: string | null;
  captions: string | null;
  poster: string | null;
}

export interface PracticeQuestion {
  id: string;
  question: string;
  answer: string;
  wrong: string[];
  why: string;
  /** The lesson to read again, if there is one. */
  lesson: string | null;
}

export interface Pack {
  course: { id: string; title: string };
  module: { id: string; number: number; title: string };
  lessons: PackLesson[];
  /** Optional practice. Versions from before it existed do not have it. */
  quiz?: PracticeQuestion[];
  /** Text that only the search and the AI use, such as typed-up slides. */
  reference: { path: string; text: string }[];
}

export interface PackProblem {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export interface PackAsset {
  path: string;
  mime: string;
  data: Buffer;
}

const ASSET_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.vtt': 'text/vtt',
};

/** Screens of a lesson are separated by a line of three or more dashes, outside code and math blocks. */
export function lessonScreens(body: string): string[] {
  const screens: string[] = [];
  let current: string[] = [];
  let fenced = false;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && /^-{3,}\s*$/.test(line)) {
      screens.push(current.join('\n').trim());
      current = [];
    } else current.push(line);
  }
  screens.push(current.join('\n').trim());
  return screens.filter(Boolean);
}

const id = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'IDs use lowercase letters, numbers and single dashes, such as "weighted-mean"')
  .max(60);
const title = z.string().trim().min(1, 'A title is missing').max(160);
const path = z.string().trim().min(1).max(200);

const manifestSchema = z.strictObject({
  format: z.literal(1, 'This version of Accord reads packs with "format": 1'),
  course: z.strictObject({ id, title }),
  module: z.strictObject({ id, number: z.number().int().min(1).max(999), title }),
  lessons: z
    .array(
      z.strictObject({
        id,
        title,
        file: path,
        minutes: z.number().int('Minutes must be a whole number').min(1).max(120),
        requires: z.array(id).max(20).default([]),
        source: z.string().trim().max(160).default(''),
        video: path.optional(),
        captions: path.optional(),
        poster: path.optional(),
      }),
    )
    .min(1, 'A pack needs at least one lesson')
    .max(200),
  quiz: path.optional(),
  reference: z.array(path).max(50).default([]),
});

const line = z.string().trim().min(1).max(600);
const quizSchema = z
  .array(
    z.strictObject({
      id,
      question: z.string().trim().min(1, 'A question is empty').max(3000),
      answer: line,
      wrong: z.array(line).min(1, 'A question needs at least one wrong answer').max(5),
      why: z.string().trim().min(1, 'Every question needs a "why"').max(1500),
      lesson: id.optional(),
    }),
  )
  .min(1, 'The file has no questions')
  .max(60);

const IMAGE = /!\[([^\]\n]*)\]\(([^)\s]+)\)/g;

/** Checks everything it can and lists all problems together, so they can be fixed in one go. */
export function readPack(input: Map<string, Buffer>): {
  pack: Pack | null;
  assets: PackAsset[];
  problems: PackProblem[];
} {
  const problems: PackProblem[] = [];
  const error = (where: string, message: string) => problems.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => problems.push({ level: 'warning', where, message });
  const failed = () => ({ pack: null, assets: [], problems });

  // Zipping a folder puts everything inside it, which is fine.
  let files = input;
  if (!files.has('pack.json')) {
    const root = [...files.keys()].find((name) => /^[^/]+\/pack\.json$/.test(name))?.replace(/pack\.json$/, '');
    if (!root) {
      error('pack.json', 'The pack has no pack.json file');
      return failed();
    }
    files = new Map([...files].filter(([name]) => name.startsWith(root)).map(([name, data]) => [name.slice(root.length), data]));
  }

  let json: unknown;
  try {
    json = JSON.parse(files.get('pack.json')!.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (cause) {
    error('pack.json', `This file is not valid JSON: ${(cause as Error).message}`);
    return failed();
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 30)) {
      error(`pack.json → ${issue.path.join('.') || 'top level'}`, issue.message);
    }
    return failed();
  }
  const manifest = parsed.data;

  const used = new Set(['pack.json']);
  const assets = new Map<string, PackAsset>();
  const readText = (name: string, where: string): string => {
    const data = files.get(name);
    if (!data) {
      error(where, `The file ${name} is not in the pack`);
      return '';
    }
    used.add(name);
    const text = data.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    if (!text) error(where, `${name} is empty`);
    if (text.includes('\uFFFD')) error(where, `${name} is not saved as UTF-8 text`);
    return text;
  };
  const addAsset = (name: string, where: string, kind: string) => {
    const data = files.get(name);
    if (!data) return error(where, `The file ${name} is not in the pack`);
    used.add(name);
    const mime = ASSET_TYPES[extname(name).toLowerCase()];
    if (!mime?.startsWith(kind)) {
      const allowed = Object.entries(ASSET_TYPES).filter(([, type]) => type.startsWith(kind)).map(([ext]) => ext);
      return error(where, `${name} cannot be used here. Use ${allowed.join(', ')}`);
    }
    if (!data.length) return error(where, `${name} is empty`);
    assets.set(name, { path: name, mime, data });
  };
  /** Points every picture at its path from the top of the pack, and checks that it is there. */
  const readPage = (name: string, where: string): string =>
    readText(name, where).replace(IMAGE, (whole, alt: string, target: string) => {
      if (/^[a-z]+:/i.test(target)) {
        error(where, `Put pictures inside the pack instead of linking to ${target}`);
        return whole;
      }
      const inPack = posix.normalize(posix.join(posix.dirname(name), target));
      const found = files.has(inPack) ? inPack : target;
      addAsset(found, where, 'image/');
      if (!alt.trim()) warn(where, `The picture ${target} has no description for people who cannot see it`);
      return `![${alt}](${found})`;
    });

  const seen = new Set<string>();
  const lessons = manifest.lessons.map((lesson): PackLesson => {
    const where = `Lesson "${lesson.id}"`;
    if (seen.has(lesson.id)) error(where, 'Two lessons have this ID. Every ID must be different');
    seen.add(lesson.id);
    if (lesson.minutes > 10) warn(where, `${lesson.minutes} minutes is long. Lessons of 2 to 5 minutes fit more sessions`);
    if (lesson.video) addAsset(lesson.video, where, 'video/');
    if (lesson.captions) addAsset(lesson.captions, where, 'text/vtt');
    if (lesson.poster) addAsset(lesson.poster, where, 'image/');
    if (lesson.video && !lesson.captions) warn(where, 'The clip has no captions');
    if (!lesson.video && (lesson.captions || lesson.poster)) warn(where, 'Captions and posters only show with a clip');
    const body = readPage(lesson.file, where);
    if (/<\/?[a-z][^>\n]*>/i.test(body.replace(/```[\s\S]*?```|`[^`\n]*`/g, ''))) {
      warn(where, 'HTML tags are shown as plain text. Use Markdown instead');
    }
    return {
      id: lesson.id,
      title: lesson.title,
      minutes: lesson.minutes,
      requires: [...new Set(lesson.requires)],
      source: lesson.source,
      body,
      video: lesson.video ?? null,
      captions: lesson.captions ?? null,
      poster: lesson.poster ?? null,
    };
  });

  const position = new Map(lessons.map((lesson, index) => [lesson.id, index]));
  lessons.forEach((lesson, index) => {
    for (const needed of lesson.requires) {
      const at = position.get(needed);
      if (at === undefined) error(`Lesson "${lesson.id}"`, `It requires "${needed}", which is not in this pack`);
      // Requiring only earlier lessons also rules out lessons that wait for each other.
      else if (at >= index) error(`Lesson "${lesson.id}"`, `It requires "${needed}", which must come earlier in the list`);
    }
  });

  const readQuiz = (name: string): PracticeQuestion[] => {
    const text = readText(name, 'Practice questions');
    if (!text) return [];
    let questions: unknown;
    try {
      questions = JSON.parse(text);
    } catch (cause) {
      error(name, `This file is not valid JSON: ${(cause as Error).message}`);
      return [];
    }
    const checked = quizSchema.safeParse(questions);
    if (!checked.success) {
      for (const issue of checked.error.issues.slice(0, 30)) {
        const [at, ...rest] = issue.path;
        error(`Practice question ${Number(at ?? 0) + 1}${rest.length ? ` → ${rest.join('.')}` : ''}`, issue.message);
      }
      return [];
    }
    const ids = new Set<string>();
    return checked.data.map((entry, index) => {
      const where = `Practice question ${index + 1}`;
      if (ids.has(entry.id)) error(where, `Two questions have the ID "${entry.id}"`);
      ids.add(entry.id);
      if (new Set([entry.answer, ...entry.wrong]).size <= entry.wrong.length) error(where, 'Two of the answers are the same');
      if (entry.lesson && !position.has(entry.lesson)) error(where, `The lesson "${entry.lesson}" is not in this pack`);
      return { ...entry, lesson: entry.lesson ?? null };
    });
  };

  const pack: Pack = {
    course: manifest.course,
    module: manifest.module,
    lessons,
    quiz: manifest.quiz ? readQuiz(manifest.quiz) : [],
    reference: manifest.reference.map((name) => ({ path: name, text: readText(name, 'Reference') })),
  };
  for (const name of files.keys()) if (!used.has(name)) warn(name, 'Nothing in the pack uses this file, so it was left out');
  return { pack, assets: [...assets.values()], problems };
}

/** Turns a saved version back into files, so it can be downloaded, edited and uploaded again. */
export function packFiles(pack: Pack): [string, string][] {
  const lessonFile = (lesson: PackLesson, index: number) => `lessons/${String(index + 1).padStart(2, '0')}-${lesson.id}.md`;
  // Pictures are stored with their path from the top of the pack, which lessons in a folder reach with "../".
  const fromFolder = (body: string) => body.replace(IMAGE, (_, alt: string, target: string) => `![${alt}](../${target})`);
  const manifest = {
    format: 1,
    course: pack.course,
    module: pack.module,
    lessons: pack.lessons.map((lesson, index) => ({
      id: lesson.id,
      title: lesson.title,
      file: lessonFile(lesson, index),
      minutes: lesson.minutes,
      ...(lesson.requires.length ? { requires: lesson.requires } : {}),
      ...(lesson.source ? { source: lesson.source } : {}),
      ...(lesson.video ? { video: lesson.video } : {}),
      ...(lesson.captions ? { captions: lesson.captions } : {}),
      ...(lesson.poster ? { poster: lesson.poster } : {}),
    })),
    ...(pack.quiz?.length ? { quiz: 'quiz.json' } : {}),
    ...(pack.reference.length ? { reference: pack.reference.map((entry) => entry.path) } : {}),
  };
  return [
    ['pack.json', `${JSON.stringify(manifest, null, 2)}\n`],
    ...pack.lessons.map((lesson, index): [string, string] => [lessonFile(lesson, index), `${fromFolder(lesson.body)}\n`]),
    ...(pack.quiz?.length
      ? [['quiz.json', `${JSON.stringify(pack.quiz.map(({ lesson, ...rest }) => (lesson ? { ...rest, lesson } : rest)), null, 2)}\n`] as [string, string]]
      : []),
    ...pack.reference.map((entry): [string, string] => [entry.path, `${entry.text}\n`]),
  ];
}
