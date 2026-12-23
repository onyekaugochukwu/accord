import { Fragment, lazy, Suspense, type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { ENGINE_LABEL, LANG_LABEL, PairSession, personColor, safeHtml, stripAnsi, type PairConfig, type PairLang, type PairOutput, type PairState, type SqlEngine } from '../lib/pair';
import { socket } from '../lib/socket';
import { resolvedTheme } from '../theme';
import type { User } from '../types';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

const PairEditor = lazy(() => import('./PairEditor'));
const LAST_LANG = 'accord.pair.lang';

/** Active PairPal sessions the person can see, and the one they are in. */
export function usePairPal(me: User, onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void) {
  const [sessions, setSessions] = useState<Record<string, PairState>>({});
  const [config, setConfig] = useState<PairConfig | null>(null);
  const [session, setSession] = useState<PairSession | null>(null);
  const [open, setOpen] = useState(true);
  const [joining, setJoining] = useState<string | null>(null);
  const [, setVersion] = useState(0);

  useEffect(() => {
    const onState = (state: PairState) =>
      setSessions((current) => {
        const next = { ...current };
        if (state.active) next[state.channelId] = state;
        else delete next[state.channelId];
        return next;
      });
    const load = () =>
      socket.emit('pair:list', {}, (reply: { sessions: PairState[]; config: PairConfig }) => {
        setSessions(Object.fromEntries((reply?.sessions ?? []).map((s) => [s.channelId, s])));
        if (reply?.config) setConfig(reply.config);
      });
    socket.on('pair:state', onState);
    socket.on('connect', load);
    if (socket.connected) load();
    return () => {
      socket.off('pair:state', onState);
      socket.off('connect', load);
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const off = session.onChange(() => {
      setVersion((v) => v + 1);
      if (session.ended) {
        if (session.notice) onNotice(session.notice, 'info');
        setSession(null);
      }
    });
    const pagehide = () => session.leave();
    window.addEventListener('pagehide', pagehide);
    return () => {
      off();
      window.removeEventListener('pagehide', pagehide);
    };
  }, [session, onNotice]);

  const start = useCallback(
    async (channelId: string) => {
      if (session?.channelId === channelId) return setOpen(true);
      session?.leave();
      setJoining(channelId);
      const next = new PairSession(channelId, { id: me.id, name: me.name });
      let lang: PairLang | undefined;
      try {
        const saved = localStorage.getItem(LAST_LANG);
        if (saved === 'python' || saved === 'r' || saved === 'sql') lang = saved;
      } catch {
        // Storage can be unavailable.
      }
      try {
        await next.start({ lang });
        setSession(next);
        setOpen(true);
      } catch (error) {
        onNotice((error as Error).message, 'warn');
        setSession(null);
      } finally {
        setJoining(null);
      }
    },
    [session, me.id, me.name, onNotice],
  );

  const leave = useCallback(() => {
    session?.leave();
    setSession(null);
  }, [session]);

  return { sessions, config, session, open, setOpen, start, leave, joining };
}

/** The header button: start PairPal here, or join the session that's on. */
export function PairButton({
  state,
  inSession,
  joining,
  onOpen,
}: {
  state: PairState | undefined;
  inSession: boolean;
  joining: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const count = state?.people.length ?? 0;
  if (inSession) {
    return (
      <button className="huddle-chip in" onClick={onOpen} title={t('pair.open')}>
        <Icon name="code" size={15} /> {t('pair.in')}
      </button>
    );
  }
  if (count) {
    const full = count >= (state?.max ?? 6);
    return (
      <button className="huddle-chip live pair" onClick={onOpen} disabled={joining || full} title={full ? t('pair.full') : t('pair.join')}>
        <Icon name="code" size={15} /> {full ? t('huddle.fullShort') : t('pair.joinCount', { count })}
      </button>
    );
  }
  return (
    <button className="icon-btn" onClick={onOpen} disabled={joining} title={t('pair.start')} aria-label={t('pair.start')}>
      <Icon name="code" size={18} />
    </button>
  );
}

/** Inline `code` in hint text, safely. */
function HintText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('`') && part.endsWith('`') ? (
          <code key={i}>{part.slice(1, -1)}</code>
        ) : part.startsWith('**') && part.endsWith('**') ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

type Table = { sql?: string; columns: { name: string; type?: string }[]; rows: unknown[][]; totalRows: number; truncated: boolean };

function ResultTable({ table }: { table: Table }) {
  const { t } = useI18n();
  return (
    <div className="pair-table-wrap">
      <table className="pair-table">
        <thead>
          <tr>
            {table.columns.map((c, i) => (
              <th key={i}>
                {c.name}
                {c.type ? <small>{c.type}</small> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className={cell === null ? 'na' : typeof cell === 'number' ? 'num' : ''}>
                  {cell === null ? 'NULL' : String(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pair-meta">
        {table.truncated ? t('pair.rowsShown', { shown: table.rows.length, total: table.totalRows }) : t('pair.rows', { count: table.totalRows })}
      </div>
    </div>
  );
}

function Display({ data, hint }: { data: Record<string, any>; hint: boolean }) {
  const html = useMemo(() => (typeof data['text/html'] === 'string' ? safeHtml(data['text/html']) : ''), [data]);
  if (data['application/vnd.pair.table+json']) return <ResultTable table={data['application/vnd.pair.table+json']} />;
  if (typeof data['image/png'] === 'string') return <img className="pair-plot" src={`data:image/png;base64,${data['image/png']}`} alt="Plot" />;
  if (hint && typeof (data['text/markdown'] ?? data['text/plain']) === 'string') {
    return (
      <div className="pair-hint">
        <Icon name="spark" size={14} />
        <span>
          <HintText text={data['text/markdown'] ?? data['text/plain']} />
        </span>
      </div>
    );
  }
  if (html) return <div className="pair-html" dangerouslySetInnerHTML={{ __html: html }} />;
  const text = data['text/markdown'] ?? data['text/plain'];
  return typeof text === 'string' ? <pre className="pair-out">{stripAnsi(text)}</pre> : null;
}

function InputBox({ prompt, onAnswer }: { prompt: string; onAnswer: (text: string | null) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  return (
    <form
      className="pair-input"
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer(value);
      }}
    >
      <label>
        <span>{prompt.trim() || t('pair.inputAsked')}</span>
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={t('pair.inputPlaceholder')} />
      </label>
      <button className="btn btn-primary btn-small" type="submit">
        {t('pair.send')}
      </button>
    </form>
  );
}

function Output({ outputs, session, nameOf }: { outputs: PairOutput[]; session: PairSession; nameOf: (id: string) => string }) {
  const { t } = useI18n();
  const end = useRef<HTMLDivElement>(null);
  const done = useMemo(() => new Set(outputs.filter((o) => o.msg.type === 'done').map((o) => o.msg.id)), [outputs]);
  const answered = useMemo(() => new Set(outputs.filter((o) => o.msg.type === 'answer').map((o) => `${o.msg.id}|${o.msg.inputId}`)), [outputs]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [outputs.length]);

  if (!outputs.length) return <div className="pair-empty">{t('pair.noOutput')}</div>;
  // Text that arrives in pieces is joined, so a printed line isn't split across boxes.
  const items: { key: number; node: ReactElement }[] = [];
  let stream: { name: string; text: string; key: number } | null = null;
  const flush = () => {
    if (!stream) return;
    items.push({ key: stream.key, node: <pre className={`pair-out ${stream.name === 'stderr' ? 'err' : ''}`}>{stripAnsi(stream.text)}</pre> });
    stream = null;
  };
  for (const { seq, msg } of outputs) {
    if (msg.type === 'stream') {
      if (stream && stream.name === msg.name) stream.text += String(msg.text ?? '');
      else {
        flush();
        stream = { name: msg.name, text: String(msg.text ?? ''), key: seq };
      }
      continue;
    }
    flush();
    if (msg.type === 'run') {
      items.push({
        key: seq,
        node: (
          <div className="pair-run">
            <Icon name="play" size={11} /> {t('pair.ranBy', { name: nameOf(msg.by) })}
          </div>
        ),
      });
    } else if (msg.type === 'display') {
      const hint = Boolean(msg.metadata?.hint || msg.metadata?.arr === 'hint' || msg.metadata?.pycode === 'hint');
      items.push({ key: seq, node: <Display data={msg.data ?? {}} hint={hint} /> });
    } else if (msg.type === 'input') {
      if (!done.has(msg.id) && !answered.has(`${msg.id}|${msg.inputId}`)) {
        items.push({ key: seq, node: <InputBox prompt={String(msg.prompt ?? '')} onAnswer={(text) => session.answer(msg.id, msg.inputId, text)} /> });
      }
    } else if (msg.type === 'answer') {
      items.push({
        key: seq,
        node: (
          <div className="pair-answer">
            › {msg.text ?? t('pair.cancelled')} <span>{t('pair.answeredBy', { name: nameOf(msg.by) })}</span>
          </div>
        ),
      });
    } else if (msg.type === 'done') {
      items.push({ key: seq, node: <div className={`pair-done ${msg.ok ? '' : 'bad'}`}>{msg.ok ? t('pair.finished', { ms: msg.ms ?? 0 }) : t('pair.failed')}</div> });
    } else if (msg.type === 'status' || msg.type === 'note') {
      items.push({ key: seq, node: <div className="pair-note">{String(msg.text ?? '')}</div> });
    }
  }
  flush();
  return (
    <div className="pair-output-list">
      {items.map((item) => (
        <Fragment key={item.key}>{item.node}</Fragment>
      ))}
      <div ref={end} />
    </div>
  );
}

export function PairPanel({
  session,
  users,
  me,
  channelLabel,
  open,
  onOpenChange,
  onLeave,
  onPost,
  onShareScreen,
  onNotice,
}: {
  session: PairSession;
  users: User[];
  me: User;
  channelLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLeave: () => void;
  onPost: (text: string) => Promise<void>;
  onShareScreen: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const state = session.state;
  const lang = state?.lang ?? 'python';
  const [dark, setDark] = useState(resolvedTheme() === 'dark');
  const file = useRef<HTMLInputElement>(null);
  const [phoneTab, setPhoneTab] = useState<'code' | 'output'>('code');

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(resolvedTheme() === 'dark'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LAST_LANG, lang);
    } catch {
      // Storage can be unavailable.
    }
  }, [lang]);

  useEffect(() => {
    if (session.notice && !session.ended) {
      onNotice(session.notice, 'info');
      session.notice = null;
    }
  });

  const nameOf = useCallback((id: string) => (id === me.id ? t('huddle.you') : users.find((u) => u.id === id)?.name ?? t('huddle.someone')), [users, me.id, t]);

  const run = useCallback(async () => {
    const error = await session.run();
    if (error) onNotice(error, 'warn');
    else setPhoneTab('output');
  }, [session, onNotice]);

  const hostName = users.find((u) => u.id === state?.hostId)?.name ?? t('huddle.someone');
  const runnerStatus = !state?.runner
    ? session.isHost
      ? t('pair.runnerLoadingMine')
      : t('pair.runnerLoading', { name: hostName })
    : state.runner.error
      ? state.runner.error
      : session.isHost
        ? t('pair.runnerReadyMine', { version: state.runner.version ?? LANG_LABEL[lang] })
        : t('pair.runnerReady', { version: state.runner.version ?? LANG_LABEL[lang], name: hostName });
  const running = (state?.running.length ?? 0) > 0;
  const langs = (Object.keys(session.config.runners) as PairLang[]).filter((l) => session.config.runners[l]);

  if (!open) {
    return (
      <div className="pair-mini" role="region" aria-label={t('pair.title')}>
        <Icon name="code" size={15} />
        <span>{t('pair.miniLabel', { where: channelLabel, lang: LANG_LABEL[lang] })}</span>
        {running ? <span className="pair-running-dot" title={t('pair.running')} /> : null}
        <button className="btn btn-ghost btn-small" onClick={() => onOpenChange(true)}>
          {t('pair.openShort')}
        </button>
        <button className="icon-btn" onClick={onLeave} title={t('pair.leave')} aria-label={t('pair.leave')}>
          <Icon name="close" size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="pair-panel" role="dialog" aria-label={t('pair.title')}>
      <header className="pair-head">
        <div className="pair-title">
          <Icon name="code" size={17} />
          <strong>{t('pair.title')}</strong>
          <span className="pair-where">{channelLabel}</span>
        </div>
        <div className="pair-people">
          {state?.people.map((p) => {
            const u = users.find((x) => x.id === p.userId);
            const host = p.userId === state.hostId;
            return (
              <span key={p.userId} className={`pair-person ${host ? 'host' : ''}`} style={{ borderColor: personColor(p.userId) }} title={host ? t('pair.hostTitle', { name: u?.name ?? nameOf(p.userId) }) : u?.name ?? nameOf(p.userId)}>
                <Avatar name={u?.name ?? '?'} avatar={u?.avatar ?? ''} size={24} />
                {session.isHost && !host ? (
                  <button className="pair-make-host" onClick={() => session.makeHost(p.userId)} title={t('pair.makeHost', { name: u?.name ?? nameOf(p.userId) })}>
                    <Icon name="play" size={9} />
                  </button>
                ) : null}
              </span>
            );
          })}
        </div>
        <div className="pair-actions">
          <button className="icon-btn" onClick={onShareScreen} title={t('pair.shareScreen')} aria-label={t('pair.shareScreen')}>
            <Icon name="screen" size={17} />
          </button>
          <button
            className="icon-btn"
            onClick={async () => {
              const code = session.text.toString().trim();
              if (!code) return onNotice(t('pair.nothingToPost'), 'info');
              await onPost(`\`\`\`${lang}\n${code}\n\`\`\``);
              onNotice(t('pair.posted'), 'success');
            }}
            title={t('pair.post')}
            aria-label={t('pair.post')}
          >
            <Icon name="send" size={17} />
          </button>
          <button className="icon-btn" onClick={() => onOpenChange(false)} title={t('pair.minimize')} aria-label={t('pair.minimize')}>
            <Icon name="chevron" size={17} />
          </button>
          <button className="btn btn-danger-ghost btn-small" onClick={onLeave}>
            {t('pair.leaveShort')}
          </button>
        </div>
      </header>

      <div className="pair-toolbar">
        <label className="pair-select">
          <span className="sr-only">{t('pair.language')}</span>
          <select value={lang} onChange={(e) => session.setLang(e.target.value as PairLang, state?.sqlEngine ?? 'sqlite')}>
            {langs.map((l) => (
              <option key={l} value={l}>
                {LANG_LABEL[l]}
              </option>
            ))}
          </select>
        </label>
        {lang === 'sql' ? (
          <label className="pair-select">
            <span className="sr-only">{t('pair.database')}</span>
            <select value={state?.sqlEngine ?? 'sqlite'} onChange={(e) => session.setLang('sql', e.target.value as SqlEngine)}>
              {(Object.keys(ENGINE_LABEL) as SqlEngine[]).map((e) => (
                <option key={e} value={e}>
                  {ENGINE_LABEL[e]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button className="btn btn-primary btn-small" onClick={() => void run()} disabled={!state?.runner || Boolean(state.runner.error)} title={t('pair.runTitle')}>
          <Icon name="play" size={13} /> {t('pair.run')}
        </button>
        <button className="btn btn-ghost btn-small" onClick={() => session.control('stop')} disabled={!running} title={t('pair.stopTitle')}>
          {t('pair.stop')}
        </button>
        <button className="btn btn-ghost btn-small" onClick={() => session.control('reset')} title={t('pair.resetTitle')}>
          {t('pair.reset')}
        </button>
        {session.isHost ? (
          <>
            <button className="btn btn-ghost btn-small" onClick={() => file.current?.click()} title={t('pair.addFileTitle')}>
              <Icon name="paperclip" size={13} /> {t('pair.addFile')}
            </button>
            <input
              ref={file}
              type="file"
              hidden
              accept=".csv,.tsv,.txt,.json,.xlsx,.xls,.parquet"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  await session.addFile(f);
                } catch (error) {
                  onNotice((error as Error).message, 'warn');
                }
              }}
            />
          </>
        ) : null}
        <span className={`pair-status ${state?.runner?.error ? 'bad' : ''}`}>
          {running ? <span className="pair-running-dot" /> : null}
          {running ? t('pair.running') : runnerStatus}
        </span>
      </div>

      <div className={`pair-body show-${phoneTab}`}>
        <div className="pair-tabs" role="tablist">
          <button role="tab" aria-selected={phoneTab === 'code'} className={phoneTab === 'code' ? 'on' : ''} onClick={() => setPhoneTab('code')}>
            {t('pair.code')}
          </button>
          <button role="tab" aria-selected={phoneTab === 'output'} className={phoneTab === 'output' ? 'on' : ''} onClick={() => setPhoneTab('output')}>
            {t('pair.output')}
          </button>
        </div>
        <section className="pair-code">
          <Suspense fallback={<div className="pair-empty">{t('pair.loadingEditor')}</div>}>
            <PairEditor session={session} lang={lang} dark={dark} onRun={() => void run()} label={t('pair.editorLabel')} />
          </Suspense>
        </section>
        <section className="pair-output" aria-live="polite">
          <div className="pair-output-head">
            <span>{t('pair.output')}</span>
            <button className="btn btn-ghost btn-small" onClick={() => session.control('clear')}>
              {t('pair.clear')}
            </button>
          </div>
          <Output outputs={session.outputs} session={session} nameOf={nameOf} />
        </section>
      </div>
    </div>
  );
}
