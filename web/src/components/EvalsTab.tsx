// AI evaluation: the retrieval test set (does the AI read the right course material for each
// question?) and, per question, a full AI answer checked for keywords.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { fmtRelative } from '../lib/format';
import type { AiEval, ExpectedSource, RetrievalHistoryEntry, RetrievalSummary } from '../types';
import { Icon } from './Icon';

type Notice = (text: string, kind?: 'info' | 'warn' | 'success') => void;
type Filter = 'all' | 'missed' | 'place' | 'unset';

interface Draft {
  id: string | null;
  question: string;
  note: string;
  keywords: string;
  tags: string;
  sources: { document: string; from: string; to: string; passage: string }[];
}

const emptyDraft = (): Draft => ({ id: null, question: '', note: '', keywords: '', tags: '', sources: [{ document: '', from: '', to: '', passage: '' }] });

function draftOf(e: AiEval): Draft {
  return {
    id: e.id,
    question: e.question,
    note: e.note,
    keywords: e.expectedKeywords.join(', '),
    tags: e.tags.join(', '),
    sources: e.expectedSources.length
      ? e.expectedSources.map((s) => ({ document: s.document.join(' | '), from: s.pages ? String(s.pages[0]) : '', to: s.pages ? String(s.pages[1]) : '', passage: s.passage ?? '' }))
      : [{ document: '', from: '', to: '', passage: '' }],
  };
}

function sourcesOf(draft: Draft): ExpectedSource[] {
  return draft.sources
    .filter((s) => s.document.trim())
    .map((s) => {
      const from = Number(s.from);
      const to = Number(s.to || s.from);
      const out: ExpectedSource = { document: s.document.split('|').map((d) => d.trim()).filter(Boolean) };
      if (Number.isInteger(from) && from > 0 && Number.isInteger(to) && to > 0) out.pages = [Math.min(from, to), Math.max(from, to)];
      if (s.passage.trim()) out.passage = s.passage.trim();
      return out;
    });
}

const csv = (value: string) => value.split(',').map((v) => v.trim()).filter(Boolean);

function sourceLabel(s: ExpectedSource): string {
  const where = s.pages ? (s.pages[0] === s.pages[1] ? ` · p. ${s.pages[0]}` : ` · p. ${s.pages[0]}–${s.pages[1]}`) : '';
  return `${s.document[0]}${where}${s.passage ? ` · “${s.passage}”` : ''}`;
}

/** The latest check for one question, in words. */
function Verdict({ evaluation }: { evaluation: AiEval }) {
  const r = evaluation.lastRetrieval;
  if (!evaluation.expectedSources.length) return <span className="eval-badge warn">Needs a source</span>;
  if (!r) return <span className="eval-badge">Not checked yet</span>;
  if (r.documentRank === null) return <span className="eval-badge bad">Not found in the top {r.k}</span>;
  if (r.pageRank === null) return <span className="eval-badge warn">Right document, other pages · #{r.documentRank}</span>;
  return <span className="eval-badge good">Found · #{r.pageRank}</span>;
}

function Meter({ label, value, help }: { label: string; value: number | string; help: string }) {
  return (
    <div className="eval-meter" title={help}>
      <strong>{typeof value === 'number' ? `${Math.round(value)}%` : value}</strong>
      <span>{label}</span>
    </div>
  );
}

export function EvalsTab({ onNotice }: { onNotice: Notice }) {
  const [evals, setEvals] = useState<AiEval[]>([]);
  const [documents, setDocuments] = useState<string[]>([]);
  const [history, setHistory] = useState<RetrievalHistoryEntry[]>([]);
  const [summary, setSummary] = useState<RetrievalSummary | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ question: string; score: number | null; hits: string[]; response: string } | null>(null);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      const [e, h, d] = await Promise.all([
        api<{ evals: AiEval[] }>('/admin/evals'),
        api<{ history: RetrievalHistoryEntry[] }>('/admin/evals/history'),
        api<{ documents: { title: string }[] }>('/kb/documents').catch(() => ({ documents: [] })),
      ]);
      setEvals(e.evals);
      setHistory(h.history);
      setDocuments([...new Set(d.documents.map((doc) => doc.title))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function checkAll(ids?: string[]) {
    setBusy(ids?.length === 1 ? ids[0]! : 'all');
    try {
      const data = await api<{ summary: RetrievalSummary; history: RetrievalHistoryEntry[]; evals: AiEval[] }>('/admin/evals/check', { body: ids ? { ids } : {} });
      setEvals(data.evals);
      setHistory(data.history);
      if (!ids) {
        setSummary(data.summary);
        if (!data.summary.checked) onNotice('Give questions an expected source first: there was nothing to check.', 'info');
      }
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(null);
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setError('');
    setBusy('save');
    const body = { question: draft.question, note: draft.note.trim(), expectedKeywords: csv(draft.keywords), tags: csv(draft.tags), expectedSources: sourcesOf(draft) };
    try {
      const data = draft.id
        ? await api<{ evals: AiEval[] }>(`/admin/evals/${draft.id}`, { method: 'PUT', body })
        : await api<{ evals: AiEval[] }>('/admin/evals', { body });
      setEvals(data.evals);
      setDraft(null);
      onNotice(draft.id ? 'Question saved.' : 'Question added.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function ask(evaluation: AiEval) {
    setBusy(`ai:${evaluation.id}`);
    try {
      const data = await api<{ score: number | null; hits: string[]; response: string }>(`/admin/evals/${evaluation.id}/run`, { method: 'POST' });
      setAnswer({ question: evaluation.question, ...data });
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setBusy(null);
    }
  }

  async function remove(evaluation: AiEval) {
    if (!window.confirm('Delete this question from the test set?')) return;
    await api(`/admin/evals/${evaluation.id}`, { method: 'DELETE' }).catch(() => undefined);
    await load();
  }

  async function importFile(f: File) {
    try {
      const data = JSON.parse(await f.text());
      const result = await api<{ added: number; skipped: number; evals: AiEval[] }>('/admin/evals/import', { body: data });
      setEvals(result.evals);
      onNotice(`Added ${result.added} question${result.added === 1 ? '' : 's'}${result.skipped ? `; ${result.skipped} were already in the set` : ''}.`, 'success');
    } catch (err) {
      onNotice(err instanceof SyntaxError ? 'That file isn’t a test set (it must be a .json file exported from Accord).' : errorMessage(err), 'warn');
    }
  }

  async function exportSet() {
    const data = await api<unknown>('/admin/evals/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'retrieval-test-set.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const counts = useMemo(() => {
    const withSource = evals.filter((e) => e.expectedSources.length);
    return {
      missed: withSource.filter((e) => e.lastRetrieval && e.lastRetrieval.documentRank === null).length,
      place: withSource.filter((e) => e.lastRetrieval && e.lastRetrieval.documentRank !== null && e.lastRetrieval.pageRank === null).length,
      unset: evals.length - withSource.length,
    };
  }, [evals]);
  const shown = evals.filter((e) => {
    const r = e.lastRetrieval;
    if (filter === 'missed') return e.expectedSources.length > 0 && r !== null && r.documentRank === null;
    if (filter === 'place') return r !== null && r.documentRank !== null && r.pageRank === null;
    if (filter === 'unset') return !e.expectedSources.length;
    return true;
  });
  const latest = summary ?? (history[0] ? { ...history[0], skipped: 0, k: 8, byNote: [], missed: [] } : null);
  const previous = history[1];
  // Per topic, from each question's latest check (so it shows even before this session's check).
  const groups = useMemo(() => {
    const m = new Map<string, { checked: number; found: number }>();
    for (const e of evals) {
      if (!e.expectedSources.length || !e.lastRetrieval) continue;
      const key = e.note.split('·')[0]!.trim() || 'Other';
      const g = m.get(key) ?? { checked: 0, found: 0 };
      g.checked += 1;
      if (e.lastRetrieval.documentRank !== null) g.found += 1;
      m.set(key, g);
    }
    return [...m.entries()]
      .map(([note, g]) => ({ note, checked: g.checked, documentAtK: (g.found / g.checked) * 100 }))
      .sort((a, b) => a.note.localeCompare(b.note, undefined, { numeric: true }));
  }, [evals]);

  return (
    <div className="stack">
      <div className="settings-intro">
        <h3>AI evaluation</h3>
        <p className="muted small">
          A test set of questions students ask, each with the course document (and pages or lesson) its answer should come from. <b>Check all</b> runs the same search
          real answers use and shows how often the AI reads the right material. It uses no AI model, so it is quick and free: run it after adding or replacing course
          files. <b>Ask the AI</b> on a question writes a full answer and checks it for the expected words.
        </p>
      </div>

      <div className="rules-box eval-summary">
        <div className="eval-summary-head">
          <div>
            <h4>Retrieval check</h4>
            <p className="muted small">
              {latest ? `Last check ${fmtRelative(history[0]?.at ?? Date.now())} · ${latest.checked} questions` : 'Not checked yet.'}
              {latest && previous ? ` · before that: ${Math.round(previous.documentAtK)}% found` : ''}
            </p>
          </div>
          <div className="group-actions">
            <button className="btn btn-ghost btn-small" onClick={() => file.current?.click()}>
              <Icon name="paperclip" size={14} /> Import
            </button>
            <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
            <button className="btn btn-ghost btn-small" onClick={() => void exportSet()} disabled={!evals.length}>
              <Icon name="download" size={14} /> Export
            </button>
            <button className="btn btn-primary btn-small" onClick={() => void checkAll()} disabled={busy === 'all' || !evals.length}>
              {busy === 'all' ? 'Checking…' : 'Check all'}
            </button>
          </div>
        </div>
        {latest && latest.checked ? (
          <>
            <div className="eval-meters">
              <Meter label={`found in the ${latest.k} passages the AI reads`} value={latest.documentAtK} help="The expected document was among the passages an answer is written from." />
              <Meter label="from the right pages or lesson" value={latest.pageAtK} help="The passage came from the expected pages (or lesson), not just the right document." />
              <Meter label="ranked first" value={latest.documentAt1} help="The expected document was the top result." />
              <Meter label="mean reciprocal rank" value={latest.mrr.toFixed(2)} help="1.00 means the right document always comes first; 0.50 means second, on average." />
            </div>
            {groups.length > 1 ? (
              <div className="eval-groups">
                {groups.map((g) => (
                  <span key={g.note} className={`eval-group ${g.documentAtK < 70 ? 'bad' : g.documentAtK < 90 ? 'warn' : 'good'}`} title={`${g.checked} questions`}>
                    {g.note} <b>{Math.round(g.documentAtK)}%</b>
                  </span>
                ))}
              </div>
            ) : null}
            {history.length > 1 ? (
              <details className="eval-history">
                <summary className="muted small">Earlier checks</summary>
                <table>
                  <thead>
                    <tr><th>When</th><th>Questions</th><th>Found</th><th>Right place</th><th>First</th></tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.at}><td>{fmtRelative(h.at)}</td><td>{h.checked}</td><td>{Math.round(h.documentAtK)}%</td><td>{Math.round(h.pageAtK)}%</td><td>{Math.round(h.documentAt1)}%</td></tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="eval-toolbar">
        <div className="seg" role="tablist" aria-label="Show">
          {([
            ['all', `All (${evals.length})`],
            ['missed', `Not found (${counts.missed})`],
            ['place', `Other pages (${counts.place})`],
            ['unset', `Needs a source (${counts.unset})`],
          ] as [Filter, string][]).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        <button className="btn btn-ghost btn-small" onClick={() => setDraft(emptyDraft())}>
          <Icon name="plus" size={14} /> Add a question
        </button>
      </div>

      {draft ? (
        <form className="rules-box stack eval-form" onSubmit={save}>
          <h4>{draft.id ? 'Edit question' : 'Add a question'}</h4>
          <div className="form-grid">
            <label className="field span-2">
              <span>Question, as a student would ask it</span>
              <input value={draft.question} onChange={(e) => setDraft({ ...draft, question: e.target.value })} required maxLength={2000} />
            </label>
            <label className="field">
              <span>Topic (groups the results, e.g. “Module 7 · p-values”)</span>
              <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} maxLength={200} />
            </label>
            <label className="field">
              <span>Words a good answer contains (comma-separated)</span>
              <input value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} placeholder="p-value, evidence" />
            </label>
            <label className="field span-2">
              <span>Search only documents tagged (leave empty to search everything, as most channels do)</span>
              <input value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="" />
            </label>
          </div>
          <div className="eval-sources">
            <span className="field-label">Where the answer should come from (any one counts)</span>
            {draft.sources.map((s, i) => (
              <div className="eval-source" key={i}>
                <input
                  list="eval-documents"
                  value={s.document}
                  onChange={(e) => setDraft({ ...draft, sources: draft.sources.map((x, j) => (j === i ? { ...x, document: e.target.value } : x)) })}
                  placeholder="Document title, or a phrase from it"
                  aria-label="Document"
                />
                <input inputMode="numeric" value={s.from} onChange={(e) => setDraft({ ...draft, sources: draft.sources.map((x, j) => (j === i ? { ...x, from: e.target.value.replace(/\D/g, '') } : x)) })} placeholder="from p." aria-label="From page" />
                <input inputMode="numeric" value={s.to} onChange={(e) => setDraft({ ...draft, sources: draft.sources.map((x, j) => (j === i ? { ...x, to: e.target.value.replace(/\D/g, '') } : x)) })} placeholder="to p." aria-label="To page" />
                <input value={s.passage} onChange={(e) => setDraft({ ...draft, sources: draft.sources.map((x, j) => (j === i ? { ...x, passage: e.target.value } : x)) })} placeholder="or a phrase in the passage (e.g. a lesson title)" aria-label="Passage" />
                <button type="button" className="icon-btn" onClick={() => setDraft({ ...draft, sources: draft.sources.filter((_, j) => j !== i) })} title="Remove" disabled={draft.sources.length === 1}>
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
            <datalist id="eval-documents">
              {documents.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setDraft({ ...draft, sources: [...draft.sources, { document: '', from: '', to: '', passage: '' }] })}>
              <Icon name="plus" size={13} /> Another place
            </button>
          </div>
          {error ? <div className="form-error">{error}</div> : null}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button className="btn btn-primary btn-small" disabled={busy === 'save' || !draft.question.trim()}>
              {busy === 'save' ? 'Saving…' : draft.id ? 'Save' : 'Add question'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="eval-list">
        {shown.map((evaluation) => (
          <div className="eval-row" key={evaluation.id}>
            <div className="eval-main">
              <strong>{evaluation.question}</strong>
              <div className="eval-meta">
                <Verdict evaluation={evaluation} />
                {evaluation.note ? <span className="muted small">{evaluation.note}</span> : null}
              </div>
              {evaluation.expectedSources.length ? (
                <div className="muted small">Expected: {evaluation.expectedSources.map(sourceLabel).join(' · or · ')}</div>
              ) : null}
              {evaluation.lastRetrieval && evaluation.lastRetrieval.pageRank === null ? (
                <div className="muted small">Came up instead: {evaluation.lastRetrieval.top.map((t) => `${t.title}${t.page ? ` p. ${t.page}` : ''}`).join(' · ') || 'nothing'}</div>
              ) : null}
            </div>
            <div className="group-actions">
              <button className="btn btn-ghost btn-small" onClick={() => void checkAll([evaluation.id])} disabled={busy === evaluation.id || !evaluation.expectedSources.length}>
                {busy === evaluation.id ? 'Checking…' : 'Check'}
              </button>
              <button className="btn btn-ghost btn-small" onClick={() => void ask(evaluation)} disabled={busy === `ai:${evaluation.id}`} title="Write a full AI answer and check it for the expected words">
                {busy === `ai:${evaluation.id}` ? 'Asking…' : 'Ask the AI'}
              </button>
              <button className="icon-btn" onClick={() => setDraft(draftOf(evaluation))} title="Edit">
                <Icon name="edit" size={15} />
              </button>
              <button className="icon-btn danger" onClick={() => void remove(evaluation)} title="Delete">
                <Icon name="trash" size={15} />
              </button>
            </div>
          </div>
        ))}
        {!shown.length ? (
          <p className="muted small eval-empty">
            {evals.length ? 'No questions here.' : 'No questions yet. Import a test set, add questions here, or use “Add to test set” on a student’s question in the chat.'}
          </p>
        ) : null}
      </div>

      {answer ? (
        <div className="rules-box eval-result">
          <h4>AI answer · {answer.score ?? '—'}% of the expected words</h4>
          <p className="muted small">{answer.question}</p>
          <p className="muted small">Words found: {answer.hits.join(', ') || 'none'}</p>
          <pre>{answer.response}</pre>
        </div>
      ) : null}
    </div>
  );
}
