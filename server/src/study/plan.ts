export type LessonState = 'new' | 'started' | 'done' | 'updated';

export interface PlanLesson {
  moduleId: string;
  id: string;
  /** Minutes that are left, which is less than the whole lesson once someone has started it. */
  minutes: number;
  requires: string[];
  state: LessonState;
  /** Finished at some point, even if the lesson has been updated since. */
  finishedBefore: boolean;
}

/**
 * Fills the time someone has without going over it. Lessons come in course order, unfinished ones
 * first, and never before the lessons they build on. This is plain code on purpose: the same input
 * always gives the same plan, and no AI is involved.
 */
export function planSession(lessons: PlanLesson[], minutes: number): { lessons: PlanLesson[]; tooLong: boolean } {
  const key = (moduleId: string, id: string) => `${moduleId}/${id}`;
  const met = new Set(lessons.filter((lesson) => lesson.finishedBefore).map((lesson) => key(lesson.moduleId, lesson.id)));
  const ready = (lesson: PlanLesson) =>
    lesson.state === 'started' || lesson.requires.every((id) => met.has(key(lesson.moduleId, id)));

  const plan: PlanLesson[] = [];
  let left = minutes;
  const add = (lesson: PlanLesson) => {
    if (lesson.minutes > left || !ready(lesson)) return;
    plan.push(lesson);
    met.add(key(lesson.moduleId, lesson.id));
    left -= lesson.minutes;
  };
  const todo = lessons.filter((lesson) => lesson.state !== 'done');
  // Course order first: a lesson opened early in a later module waits for its module's turn.
  // Within the current module, lessons already started come first.
  const modules = [...new Set(todo.map((lesson) => lesson.moduleId))];
  for (const moduleId of modules) {
    const inModule = todo.filter((lesson) => lesson.moduleId === moduleId);
    inModule.filter((lesson) => lesson.state === 'started').forEach(add);
    inModule.filter((lesson) => lesson.state !== 'started').forEach(add);
    // A few spare minutes are no reason to jump ahead to the next module.
    if (inModule.some((lesson) => !plan.includes(lesson))) break;
  }
  if (plan.length) return { lessons: plan, tooLong: false };
  const current = todo.filter((lesson) => lesson.moduleId === modules[0]);
  const next = current.find((lesson) => lesson.state === 'started') ?? current.find(ready) ?? todo.find(ready);
  return { lessons: next ? [next] : [], tooLong: Boolean(next) };
}
