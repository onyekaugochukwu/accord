import { useLayoutEffect, useRef, useState } from 'react';

type Katex = typeof import('katex').default;
let katexModule: Katex | null = null;
let loading: Promise<Katex> | null = null;

/** KaTeX is large, so chat loads it only once a message contains maths. */
function loadKatex(): Promise<Katex> {
  if (katexModule) return Promise.resolve(katexModule);
  loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([mod]) => {
    katexModule = mod.default;
    return katexModule;
  });
  return loading;
}

/** One formula from a chat message. Until KaTeX has loaded (or if the TeX is invalid) the source shows instead. */
export function MathTex({ tex, display }: { tex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(Boolean(katexModule));

  useLayoutEffect(() => {
    let live = true;
    const draw = (katex: Katex) => {
      const node = ref.current;
      if (!live || !node) return;
      try {
        katex.render(tex, node, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, maxSize: 20, maxExpand: 500 });
        setReady(true);
      } catch {
        node.textContent = tex;
      }
    };
    if (katexModule) draw(katexModule);
    else void loadKatex().then(draw).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [tex, display]);

  const Tag = display ? 'div' : 'span';
  return (
    <Tag className={display ? 'chat-math display' : 'chat-math'} dir="ltr">
      {ready ? null : <code className="chat-math-src">{tex}</code>}
      <span ref={ref} />
    </Tag>
  );
}
