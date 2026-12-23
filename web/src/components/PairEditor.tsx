// The shared editor: Monaco bound to the session's Yjs document, with everyone's cursor.
// Monaco is large, so this file (and Monaco) loads only when someone opens PairPal.
import { useEffect, useRef } from 'react';
import { MonacoBinding } from 'y-monaco';
import * as monaco from '../lib/pair-monaco';
import type { PairLang, PairSession } from '../lib/pair';

const MONACO_LANG: Record<PairLang, string> = { python: 'python', r: 'r', sql: 'sql' };

export default function PairEditor({
  session,
  lang,
  dark,
  onRun,
  label,
}: {
  session: PairSession;
  lang: PairLang;
  dark: boolean;
  onRun: () => void;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const runRef = useRef(onRun);
  runRef.current = onRun;

  useEffect(() => {
    if (!host.current) return;
    const model = monaco.editor.createModel('', MONACO_LANG[lang]);
    const editor = monaco.editor.create(host.current, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 14,
      lineNumbersMinChars: 3,
      scrollBeyondLastLine: false,
      tabSize: lang === 'python' ? 4 : 2,
      insertSpaces: true,
      wordWrap: 'on',
      ariaLabel: label,
      theme: dark ? 'vs-dark' : 'vs',
      renderLineHighlight: 'line',
      padding: { top: 8 },
    });
    editorRef.current = editor;
    const binding = new MonacoBinding(session.text, model, new Set([editor]), session.awareness);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current());
    editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => runRef.current());
    editor.focus();
    return () => {
      binding.destroy();
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
    // The editor is made once per session; language and theme changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, MONACO_LANG[lang]);
    editorRef.current?.updateOptions({ tabSize: lang === 'python' ? 4 : 2 });
  }, [lang]);

  useEffect(() => {
    monaco.editor.setTheme(dark ? 'vs-dark' : 'vs');
  }, [dark]);

  // Everyone else's cursor and selection in their colour, with their name on hover.
  useEffect(() => {
    const style = document.createElement('style');
    document.head.appendChild(style);
    const paint = () => {
      const rules: string[] = [];
      session.awareness.getStates().forEach((state, clientId) => {
        const user = (state as { user?: { name?: string; color?: string } }).user;
        if (!user?.color || clientId === session.doc.clientID) return;
        const name = (user.name ?? '').replace(/["\\\n]/g, '');
        rules.push(
          `.yRemoteSelection-${clientId}{background-color:color-mix(in srgb, ${user.color} 25%, transparent)}`,
          `.yRemoteSelectionHead-${clientId}{position:absolute;border-left:2px solid ${user.color};height:100%;box-sizing:border-box}`,
          `.yRemoteSelectionHead-${clientId}::after{content:"${name}";position:absolute;top:-1.3em;left:-2px;font:600 11px/1.3 system-ui;color:#fff;background:${user.color};padding:0 4px;border-radius:3px 3px 3px 0;white-space:nowrap;pointer-events:none}`,
        );
      });
      style.textContent = rules.join('\n');
    };
    paint();
    session.awareness.on('change', paint);
    return () => {
      session.awareness.off('change', paint);
      style.remove();
    };
  }, [session]);

  return <div className="pair-editor" ref={host} />;
}
