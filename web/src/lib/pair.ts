/**
 * PairPal, the browser side. Everyone edits one shared document (Yjs, kept in step through the
 * server, with everyone's cursor). The host's browser also runs the code: it opens pycode, arr
 * or dbify in a hidden frame ("runner mode"), hands it the code when anyone presses Run, and
 * sends what comes back to the server, which passes it to everyone.
 */
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { socket } from './socket';

export type PairLang = 'python' | 'r' | 'sql';
export type SqlEngine = 'sqlite' | 'duckdb' | 'postgres';

export interface PairState {
  channelId: string;
  active: boolean;
  startedAt: number | null;
  lang: PairLang | null;
  sqlEngine: SqlEngine | null;
  hostId: string | null;
  runner: { version?: string; features?: { input?: boolean; interrupt?: boolean }; error?: string } | null;
  running: string[];
  people: { userId: string; joinedAt: number }[];
  max: number;
}

export interface PairConfig {
  runners: Partial<Record<PairLang, string>>;
  maxPeople: number;
}

/** One item in the shared output. Shapes follow the runner protocol, plus 'run', 'answer' and 'note'. */
export type PairOutput = { seq: number; msg: Record<string, any> };

export const LANG_LABEL: Record<PairLang, string> = { python: 'Python', r: 'R', sql: 'SQL' };
export const ENGINE_LABEL: Record<SqlEngine, string> = { sqlite: 'SQLite', duckdb: 'DuckDB', postgres: 'PostgreSQL' };

/** A colour per person, for their cursor and name tag. */
export function personColor(userId: string): string {
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 70% 45%)`;
}

const toBytes = (v: unknown) => (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer));
const RUNNER_TIMEOUT_MS = 120_000;

export class PairSession {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getText('code');
  readonly awareness = new Awareness(this.doc);
  state: PairState | null = null;
  config: PairConfig = { runners: {}, maxPeople: 6 };
  outputs: PairOutput[] = [];
  notice: string | null = null;
  ended = false;
  private listeners = new Set<() => void>();
  private offs: (() => void)[] = [];
  private frame: HTMLIFrameElement | null = null;
  private frameKey = '';
  private frameOrigin = '';
  private helloTimer: ReturnType<typeof setInterval> | null = null;
  private runnerTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly channelId: string,
    readonly me: { id: string; name: string },
  ) {}

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const fn of this.listeners) fn();
  }

  get isHost() {
    return this.state?.hostId === this.me.id;
  }

  async start(options: { lang?: PairLang; sqlEngine?: SqlEngine } = {}) {
    const reply = await new Promise<any>((resolve) => socket.emit('pair:join', { channelId: this.channelId, ...options }, resolve));
    if (!reply?.ok) throw new Error(reply?.error ?? 'Couldn’t open PairPal.');
    this.config = reply.config;
    this.state = reply.state;
    this.outputs = reply.outputs ?? [];
    Y.applyUpdate(this.doc, toBytes(reply.doc), 'remote');
    if (reply.awareness) applyAwarenessUpdate(this.awareness, toBytes(reply.awareness), 'remote');
    this.awareness.setLocalStateField('user', { id: this.me.id, name: this.me.name, color: personColor(this.me.id) });
    this.listen();
    this.syncRunner();
    this.changed();
  }

  private listen() {
    const mine = (p: { channelId?: string }) => p?.channelId === this.channelId;
    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin !== 'remote') socket.emit('pair:doc', { channelId: this.channelId, update });
    };
    const onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === 'remote') return;
      const ids = [...added, ...updated, ...removed].filter((id) => id === this.doc.clientID);
      if (ids.length) socket.emit('pair:awareness', { channelId: this.channelId, update: encodeAwarenessUpdate(this.awareness, ids) });
    };
    this.doc.on('update', onDocUpdate);
    this.awareness.on('update', onAwareness);
    const handlers: Record<string, (p: any) => void> = {
      'pair:doc': (p) => mine(p) && Y.applyUpdate(this.doc, toBytes(p.update), 'remote'),
      'pair:awareness': (p) => mine(p) && applyAwarenessUpdate(this.awareness, toBytes(p.update), 'remote'),
      'pair:output': (p) => {
        if (!mine(p)) return;
        this.outputs = [...this.outputs, { seq: p.seq, msg: p.msg }];
        if (this.outputs.length > 600) this.outputs = this.outputs.slice(-500);
        this.changed();
      },
      'pair:cleared': (p) => {
        if (!mine(p)) return;
        this.outputs = [];
        this.changed();
      },
      'pair:state': (p: PairState) => {
        if (!mine(p)) return;
        if (!p.active) return this.end('The PairPal session ended.');
        this.state = p;
        this.syncRunner();
        this.changed();
      },
      'pair:notice': (p) => {
        if (!mine(p)) return;
        this.notice = p.text;
        this.changed();
      },
      'pair:ended-here': (p) => mine(p) && this.end('You opened this PairPal session on another device or tab.'),
      // Host only: the server hands the host the code to run and the controls.
      'pair:exec': (p) => mine(p) && this.toRunner({ type: 'run', id: p.runId, code: p.code }),
      'pair:input': (p) => mine(p) && this.toRunner({ type: 'input', inputId: p.inputId, text: p.text }),
      'pair:control': (p) => mine(p) && this.toRunner({ type: p.action }),
    };
    for (const [event, fn] of Object.entries(handlers)) {
      socket.on(event, fn);
      this.offs.push(() => socket.off(event, fn));
    }
    // After a lost connection the server has forgotten us: join again (the document is merged).
    const rejoin = () => {
      socket.emit('pair:join', { channelId: this.channelId }, (reply: any) => {
        if (!reply?.ok) return this.end(reply?.error ?? 'The PairPal session ended.');
        this.state = reply.state;
        this.outputs = reply.outputs ?? [];
        Y.applyUpdate(this.doc, toBytes(reply.doc), 'remote');
        // Send anything typed while offline.
        socket.emit('pair:doc', { channelId: this.channelId, update: Y.encodeStateAsUpdate(this.doc) });
        if (reply.awareness) applyAwarenessUpdate(this.awareness, toBytes(reply.awareness), 'remote');
        this.awareness.setLocalStateField('user', { id: this.me.id, name: this.me.name, color: personColor(this.me.id) });
        this.frameKey = ''; // tell the server about the runner again
        this.syncRunner();
        this.changed();
      });
    };
    socket.io.on('reconnect', rejoin);
    window.addEventListener('message', this.onRunnerMessage);
    this.offs.push(
      () => this.doc.off('update', onDocUpdate),
      () => this.awareness.off('update', onAwareness),
      () => socket.io.off('reconnect', rejoin),
      () => window.removeEventListener('message', this.onRunnerMessage),
    );
  }

  /* ---------------- everyone ---------------- */

  run(): Promise<string | null> {
    return new Promise((resolve) => socket.emit('pair:run', { channelId: this.channelId }, (r: any) => resolve(r?.error ?? null)));
  }
  answer(runId: string, inputId: number, text: string | null) {
    socket.emit('pair:input', { channelId: this.channelId, runId, inputId, text });
  }
  control(action: 'stop' | 'reset' | 'clear') {
    socket.emit('pair:control', { channelId: this.channelId, action });
  }
  setLang(lang: PairLang, sqlEngine?: SqlEngine) {
    socket.emit('pair:lang', { channelId: this.channelId, lang, sqlEngine });
  }
  makeHost(userId: string) {
    socket.emit('pair:host', { channelId: this.channelId, userId });
  }

  /** Host only: a data file for the code to read (CSV and so on). In SQL it becomes a table. */
  async addFile(file: File) {
    if (!this.isHost || !this.frame) throw new Error('Only the person whose browser runs the code can add files.');
    if (file.size > 25 * 1024 * 1024) throw new Error('Files up to 25 MB can be added.');
    const data = new Uint8Array(await file.arrayBuffer());
    this.toRunner({ type: 'file', name: file.name, data }, [data.buffer]);
    socket.emit('pair:out', { channelId: this.channelId, msg: { type: 'status', text: `${this.me.name} added ${file.name}.` } });
  }

  leave() {
    if (this.ended) return;
    socket.emit('pair:leave', { channelId: this.channelId });
    this.end(null);
  }

  private end(notice: string | null) {
    if (this.ended) return;
    this.ended = true;
    this.notice = notice;
    this.closeRunner();
    for (const off of this.offs.splice(0)) off();
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'left');
    this.changed();
    this.awareness.destroy();
    this.doc.destroy();
  }

  /* ---------------- the host's runner ---------------- */

  /** Opens, swaps or closes the hidden runner to match who hosts and which language is chosen. */
  private syncRunner() {
    const s = this.state;
    const url = s?.lang ? this.config.runners[s.lang] : undefined;
    const want = this.isHost && s?.lang && url ? `${s.lang}|${s.lang === 'sql' ? s.sqlEngine : ''}|${url}` : '';
    if (want === this.frameKey) {
      // The server forgot the runner (a language switch it made, say) though ours is the same: report it again.
      if (want && !s?.runner && this.readyInfo) socket.emit('pair:runner', { channelId: this.channelId, info: this.readyInfo });
      return;
    }
    this.closeRunner();
    this.frameKey = want;
    if (!want || !url) return;
    const frame = document.createElement('iframe');
    const src = new URL(url);
    src.searchParams.set('pair', 'runner');
    frame.src = src.href;
    frame.title = 'PairPal code runner';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.allow = 'cross-origin-isolated';
    Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', left: '-10px', top: '-10px', border: '0', opacity: '0', pointerEvents: 'none' });
    document.body.appendChild(frame);
    this.frame = frame;
    this.frameOrigin = src.origin;
    this.readyInfo = null;
    // The runner listens only once its code has loaded: keep saying hello until it answers.
    const hello = () => this.toRunner({ type: 'hello', options: { engine: s?.sqlEngine ?? 'sqlite' } });
    frame.addEventListener('load', hello);
    this.helloTimer = setInterval(hello, 1000);
    this.runnerTimeout = setTimeout(() => {
      if (this.readyInfo) return;
      socket.emit('pair:runner', { channelId: this.channelId, info: { error: `The ${LANG_LABEL[s!.lang!]} runner didn’t start. Check the internet connection, then reload.` } });
    }, RUNNER_TIMEOUT_MS);
  }

  private readyInfo: Record<string, unknown> | null = null;

  private closeRunner() {
    if (this.helloTimer) clearInterval(this.helloTimer);
    if (this.runnerTimeout) clearTimeout(this.runnerTimeout);
    this.helloTimer = this.runnerTimeout = null;
    this.frame?.remove();
    this.frame = null;
    this.readyInfo = null;
    this.frameKey = '';
  }

  private toRunner(msg: Record<string, unknown>, transfer: Transferable[] = []) {
    if (!this.isHost || !this.frame?.contentWindow) return;
    this.frame.contentWindow.postMessage({ pp: 1, ...msg }, this.frameOrigin, transfer);
  }

  private onRunnerMessage = (ev: MessageEvent) => {
    if (!this.frame || ev.source !== this.frame.contentWindow || ev.origin !== this.frameOrigin) return;
    const m = ev.data;
    if (!m || m.pp !== 1 || typeof m.type !== 'string') return;
    const { pp: _pp, ...msg } = m;
    if (msg.type === 'ready') {
      if (this.helloTimer) clearInterval(this.helloTimer);
      this.helloTimer = null;
      this.readyInfo = { version: msg.version, features: msg.features ?? {} };
      socket.emit('pair:runner', { channelId: this.channelId, info: this.readyInfo });
      return;
    }
    socket.emit('pair:out', { channelId: this.channelId, msg });
  };
}

/* ---------------- showing output safely ---------------- */

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, '');

const ALLOWED_TAGS = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'CAPTION', 'SMALL', 'BR', 'B', 'STRONG', 'I', 'EM', 'CODE', 'PRE', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI', 'SUB', 'SUP']);

/**
 * Output HTML (data frames from arr and pycode) comes from code someone typed, through another
 * site: keep only plain table and text markup, with no attributes but a few safe classes.
 */
export function safeHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const clean = (node: Element): Node => {
    const out = document.createElement(ALLOWED_TAGS.has(node.tagName) ? node.tagName.toLowerCase() : 'span');
    const cls = node.getAttribute('class');
    if (cls && /^(dataframe|na|index)( |$)/.test(cls)) out.className = cls.split(' ')[0]!;
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) out.appendChild(document.createTextNode(child.textContent ?? ''));
      else if (child.nodeType === Node.ELEMENT_NODE && !['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'TEMPLATE'].includes((child as Element).tagName)) {
        out.appendChild(clean(child as Element));
      }
    }
    return out;
  };
  const root = parsed.body.firstElementChild;
  if (!root) return '';
  const wrapper = document.createElement('div');
  wrapper.appendChild(clean(root));
  return wrapper.innerHTML;
}
