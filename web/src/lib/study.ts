import { ApiError } from './api';

export type LessonState = 'new' | 'started' | 'done' | 'updated';

export interface LessonSummary {
  id: string;
  title: string;
  minutes: number;
  minutesLeft: number;
  requires: string[];
  source: string;
  video: boolean;
  state: LessonState;
}

export interface PracticeQuestion {
  id: string;
  question: string;
  answer: string;
  wrong: string[];
  why: string;
  lesson: string | null;
}

export interface StudyModule {
  id: string;
  number: number;
  title: string;
  questions: number;
  practice: { best: number; total: number } | null;
  lessons: LessonSummary[];
}

export interface StudyCourse {
  id: string;
  title: string;
  modules: StudyModule[];
}

export interface Session {
  lessons: { moduleId: string; id: string; minutes: number }[];
  tooLong: boolean;
  total: number;
}

export interface LessonContent {
  id: string;
  title: string;
  minutes: number;
  requires: string[];
  source: string;
  versionId: string;
  screens: string[];
  video: string | null;
  captions: string | null;
  poster: string | null;
}

export interface OpenLesson extends LessonContent {
  moduleId: string;
  step: number;
  finished: boolean;
}

export interface PackProblem {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export interface LessonChange {
  id: string;
  title: string;
  kind: 'added' | 'changed' | 'removed' | 'moved';
  details: string[];
}

export interface StaffModule {
  id: string;
  course: { id: string; title: string };
  number: number;
  title: string;
  liveNumber: number | null;
  canUndo: boolean;
  undoNumber: number | null;
  versions: {
    id: string;
    number: number;
    state: 'live' | 'old' | 'draft';
    canPublish: boolean;
    lessons: number;
    createdAt: number;
    publishedAt: number | null;
  }[];
}

export interface StaffVersion {
  id: string;
  number: number;
  course: { id: string; title: string };
  module: { id: string; number: number; title: string };
  isLive: boolean;
  liveNumber: number | null;
  warnings: PackProblem[];
  changes: { lessons: LessonChange[]; other: string[] };
  lessons: LessonContent[];
  quiz: PracticeQuestion[];
}

export async function uploadPack(file: File): Promise<{ versionId: string | null; problems: PackProblem[] }> {
  const response = await fetch('/api/study/staff/packs', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 413) throw new ApiError(413, 'This pack is larger than the upload limit set on the server.');
    throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : `The upload failed (${response.status})`);
  }
  return data;
}
