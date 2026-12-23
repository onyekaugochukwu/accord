import express, { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth, requireReviewer, type AuthedRequest } from '../auth.js';
import { env } from '../env.js';
import { asyncHandler, param, parse } from '../http.js';
import { sendStoredFile } from '../routes/files.js';
import {
  courseOverview,
  deleteDraft,
  openLesson,
  practiceQuestions,
  publishVersion,
  recordProgress,
  resetLesson,
  savePractice,
  sessionFor,
  staffModules,
  staffVersion,
  studyFile,
  undoPublish,
  uploadPack,
  versionZip,
} from './store.js';

export const studyRouter = Router();
studyRouter.use(requireAuth);

const me = (req: express.Request) => (req as AuthedRequest).user!;

studyRouter.get('/courses', (req, res) => {
  res.json({ courses: courseOverview(me(req).workspaceId, me(req).id) });
});

const sessionSchema = z.object({ minutes: z.coerce.number().int().min(1).max(240) });

studyRouter.get('/courses/:id/session', (req, res) => {
  const { minutes } = parse(sessionSchema, req.query);
  res.json(sessionFor(me(req).workspaceId, me(req).id, param(req, 'id'), minutes));
});

studyRouter.post('/modules/:id/lessons/:lesson/open', (req, res) => {
  res.json({ lesson: openLesson(me(req).workspaceId, me(req).id, param(req, 'id'), param(req, 'lesson')) });
});

const progressSchema = z.object({
  versionId: z.string().max(60),
  step: z.number().int().min(0).max(1000),
  done: z.boolean().default(false),
});

studyRouter.put('/modules/:id/lessons/:lesson/progress', (req, res) => {
  const input = parse(progressSchema, req.body);
  recordProgress(me(req).workspaceId, me(req).id, param(req, 'id'), param(req, 'lesson'), input);
  res.json({ ok: true });
});

studyRouter.delete('/modules/:id/lessons/:lesson/progress', (req, res) => {
  res.json({ ok: resetLesson(me(req).workspaceId, me(req).id, param(req, 'id'), param(req, 'lesson')) });
});

studyRouter.get('/modules/:id/practice', (req, res) => {
  res.json(practiceQuestions(me(req).workspaceId, param(req, 'id')));
});

const practiceSchema = z.object({ correct: z.number().int().min(0).max(60) });

studyRouter.post('/modules/:id/practice', (req, res) => {
  const { correct } = parse(practiceSchema, req.body);
  savePractice(me(req).workspaceId, me(req).id, param(req, 'id'), correct);
  res.json({ ok: true });
});

studyRouter.get('/assets/:version', (req, res, next) => {
  // Only pictures, clips and captions are ever stored for lessons, so all of them may open in the page.
  sendStoredFile(res, studyFile(me(req), param(req, 'version'), String(req.query.path ?? '')), next, true);
});

const staff = Router();
studyRouter.use('/staff', requireReviewer, staff);

staff.get('/modules', (req, res) => {
  res.json({ modules: staffModules(me(req).workspaceId) });
});

staff.get('/versions/:id', (req, res) => {
  res.json({ version: staffVersion(me(req).workspaceId, param(req, 'id')) });
});

staff.get('/versions/:id/download', (req, res) => {
  const { name, zip } = versionZip(me(req).workspaceId, param(req, 'id'));
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.type('application/zip').send(zip);
});

staff.post(
  '/packs',
  requireAdmin,
  express.raw({ type: 'application/octet-stream', limit: env.maxUploadBytes }),
  asyncHandler(async (req, res) => {
    const user = me(req);
    const zip = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const result = await uploadPack({ workspaceId: user.workspaceId, userId: user.id, zip });
    if (result.versionId) {
      audit({ workspaceId: user.workspaceId, actorId: user.id, action: 'study.upload', targetType: 'study_version', targetId: result.versionId });
    }
    res.status(result.versionId ? 201 : 200).json(result);
  }),
);

const publishSchema = z.object({ reallyChanged: z.array(z.string().max(60)).max(200).default([]) });

staff.post(
  '/versions/:id/publish',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const user = me(req);
    const versionId = param(req, 'id');
    const { reallyChanged } = parse(publishSchema, req.body);
    const result = await publishVersion(user.workspaceId, versionId, reallyChanged);
    audit({ workspaceId: user.workspaceId, actorId: user.id, action: 'study.publish', targetType: 'study_version', targetId: versionId, detail: { reallyChanged } });
    res.json(result);
  }),
);

staff.post(
  '/modules/:id/undo',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const user = me(req);
    const moduleId = param(req, 'id');
    const result = await undoPublish(user.workspaceId, moduleId);
    audit({ workspaceId: user.workspaceId, actorId: user.id, action: 'study.undo', targetType: 'study_module', targetId: moduleId });
    res.json(result);
  }),
);

staff.delete('/versions/:id', requireAdmin, (req, res) => {
  const user = me(req);
  const versionId = param(req, 'id');
  deleteDraft(user.workspaceId, versionId);
  audit({ workspaceId: user.workspaceId, actorId: user.id, action: 'study.delete_draft', targetType: 'study_version', targetId: versionId });
  res.json({ ok: true });
});
