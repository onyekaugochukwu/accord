import { db, getChannel, getWorkspace, workspaceSettings } from '../db.js';
import { getProviderConfig, embedOne, chatCompleteWithFallback, type ChatMessage } from './providers.js';
import { hybridSearch, citationLabel } from '../search.js';
import { safeJson, newId, now } from '../util.js';

interface EvalRow {
  id: string;
  workspace_id: string;
  question: string;
  expected_keywords: string;
  tags: string;
}

export async function runEval(evalId: string, workspaceId: string) {
  const row = db
    .prepare('SELECT * FROM ai_evals WHERE id=? AND workspace_id=?')
    .get(evalId, workspaceId) as EvalRow | undefined;
  if (!row) throw new Error('Evaluation not found');
  const workspace = getWorkspace()!;
  const settings = workspaceSettings(workspace);
  const chat = getProviderConfig(workspace.id, 'chat');
  const fallback = getProviderConfig(workspace.id, 'chat_fallback');
  const embedding = getProviderConfig(workspace.id, 'embedding');
  if (!chat?.model) throw new Error('No chat provider is configured');

  let queryEmbedding: Float32Array | null = null;
  if (embedding) {
    const vector = await embedOne(embedding, row.question);
    if (vector) queryEmbedding = new Float32Array(vector);
  }
  const chunks = await hybridSearch({
    workspaceId,
    question: row.question,
    scopes: safeJson<string[]>(row.tags, []),
    queryEmbedding,
    topK: 6,
  });
  const citations = chunks.map((chunk, index) => ({
    kind: 'kb' as const,
    label: `S${index + 1}`,
    title: chunk.title,
    url: chunk.sourceUrl,
    page: chunk.meta.page,
    start: chunk.meta.start,
    excerpt: chunk.text.slice(0, 240),
    documentId: chunk.documentId,
  }));
  const context = chunks
    .map((chunk, index) => `[S${index + 1}] ${citationLabel(chunk)}\n${chunk.text}`)
    .join('\n\n');

  const system = [
    `You are Accord AI. Answer the evaluation question using only the supplied context.`,
    `Cite sources with [S#]. If the context is insufficient, say so.`,
    `Workspace: ${workspace.name}.`,
    settings.promptTemplate
      ? settings.promptTemplate
          .replaceAll('{{workspace}}', workspace.name)
          .replaceAll('{{channel}}', 'evaluation')
          .replaceAll('{{date}}', new Date().toISOString().slice(0, 10))
          .replaceAll('{{extra}}', settings.systemPromptExtra)
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  const messages: ChatMessage[] = [
    {
      role: 'user',
      content: `Evaluation question:\n${row.question}\n\n--- SOURCES ---\n${
        context || '(No matching sources.)'
      }`,
    },
  ];

  try {
    const result = await chatCompleteWithFallback(chat, fallback, system, messages, 900);
    const expected = safeJson<string[]>(row.expected_keywords, []);
    const lower = result.text.toLowerCase();
    const hits = expected.filter((keyword) => lower.includes(keyword.toLowerCase()));
    const score = expected.length ? Math.round((hits.length / expected.length) * 100) : null;
    db.prepare(
      `INSERT INTO ai_eval_runs
        (id,eval_id,workspace_id,status,response,score,provider,model,error,citations,created_at)
       VALUES (?,?,?,'ok',?,?,?,?,NULL,?,?)`,
    ).run(
      newId(),
      row.id,
      workspaceId,
      result.text,
      score,
      result.provider,
      result.model,
      JSON.stringify(citations),
      now(),
    );
    return { response: result.text, score, hits, expected, citations, provider: result.provider, model: result.model };
  } catch (error) {
    db.prepare(
      `INSERT INTO ai_eval_runs
        (id,eval_id,workspace_id,status,response,score,provider,model,error,citations,created_at)
       VALUES (?,?,?,'failed','',NULL,NULL,NULL,?,'[]',?)`,
    ).run(newId(), row.id, workspaceId, (error as Error).message.slice(0, 500), now());
    throw error;
  }
}

export function listEvals(workspaceId: string) {
  const rows = db
    .prepare(
      `SELECT e.*, u.name AS created_by_name,
              (SELECT score FROM ai_eval_runs r WHERE r.eval_id=e.id ORDER BY r.created_at DESC LIMIT 1) AS last_score,
              (SELECT status FROM ai_eval_runs r WHERE r.eval_id=e.id ORDER BY r.created_at DESC LIMIT 1) AS last_status,
              (SELECT created_at FROM ai_eval_runs r WHERE r.eval_id=e.id ORDER BY r.created_at DESC LIMIT 1) AS last_run_at
       FROM ai_evals e LEFT JOIN users u ON u.id=e.created_by
       WHERE e.workspace_id=? ORDER BY e.created_at`,
    )
    .all(workspaceId) as unknown as {
    id: string;
    question: string;
    expected_keywords: string;
    tags: string;
    expected_sources: string;
    note: string;
    source_message_id: string | null;
    last_retrieval: string | null;
    created_by_name: string | null;
    last_score: number | null;
    last_status: string | null;
    last_run_at: number | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    question: row.question,
    expectedKeywords: safeJson<string[]>(row.expected_keywords, []),
    tags: safeJson<string[]>(row.tags, []),
    expectedSources: safeJson<unknown[]>(row.expected_sources, []),
    note: row.note,
    sourceMessageId: row.source_message_id,
    lastRetrieval: row.last_retrieval ? safeJson<unknown>(row.last_retrieval, null) : null,
    createdBy: row.created_by_name,
    lastScore: row.last_score,
    lastStatus: row.last_status,
    lastRunAt: row.last_run_at,
  }));
}
