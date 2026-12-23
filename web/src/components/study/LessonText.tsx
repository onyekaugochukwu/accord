import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { renderBody, renderInline } from '../../lib/format';

function MathBlock({ tex }: { tex: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    katex.render(tex, node, { displayMode: true, throwOnError: false });
    // Long formulas shrink a little to fit a phone. Past that they scroll instead.
    const fit = () => {
      node.style.fontSize = '';
      const scale = node.clientWidth / node.scrollWidth;
      if (scale < 1) node.style.fontSize = `${parseFloat(getComputedStyle(node).fontSize) * Math.max(0.72, scale * 0.99)}px`;
    };
    fit();
    // The math fonts change the width once they have loaded.
    void document.fonts?.ready.then(fit);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [tex]);
  return <div className="lesson-math" ref={ref} dir="ltr" />;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());

/** Lesson Markdown: what chat messages can do, plus tables, math and pictures from the pack. */
export function LessonText({ text, versionId }: { text: string; versionId: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split('\n');
  let plain: string[] = [];
  const add = (node: (key: string) => ReactNode) => blocks.push(node(`b${blocks.length}`));
  const flush = () => {
    const body = plain.join('\n');
    plain = [];
    if (body.trim()) add((key) => <div key={key}>{renderBody(body, [], key)}</div>);
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = /^\s*```(\S*)\s*$/.exec(line);
    if (fence) {
      const inside: string[] = [];
      let end = index + 1;
      while (end < lines.length && !/^\s*```\s*$/.test(lines[end]!)) inside.push(lines[end++]!);
      if (fence[1] === 'math' || fence[1] === 'latex') {
        flush();
        add((key) => <MathBlock key={key} tex={inside.join('\n')} />);
      } else plain.push(line, ...inside, '```');
      index = end;
      continue;
    }
    if (line.trim().startsWith('|') && /^\s*\|?(\s*:?-+:?\s*\|)+\s*(:?-+:?\s*)?$/.test(lines[index + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index]!.trim().startsWith('|')) rows.push(cells(lines[index++]!));
      index -= 1;
      add((key) => (
        <div className="lesson-table" key={key}>
          <table>
            <thead>
              <tr>{head.map((cell, at) => <th key={at}>{renderInline(cell, [], `${key}-h${at}`)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, rowAt) => (
                <tr key={rowAt}>
                  {head.map((_, at) => <td key={at}>{renderInline(row[at] ?? '', [], `${key}-${rowAt}-${at}`)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ));
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      add((key) => <h2 key={key}>{renderInline(heading[1]!, [], key)}</h2>);
      continue;
    }
    const image = /^(.*?)!\[([^\]]*)\]\(([^)\s]+)\)(.*)$/.exec(line);
    if (image) {
      if (image[1]!.trim()) plain.push(image[1]!);
      flush();
      const src = `/api/study/assets/${versionId}?path=${encodeURIComponent(image[3]!)}`;
      // Tapping a picture opens it full size, so wide screenshots can be zoomed on a phone.
      add((key) => (
        <a key={key} className="lesson-picture" href={src} target="_blank" rel="noopener" title="Open full size">
          <img src={src} alt={image[2]} loading="lazy" />
        </a>
      ));
      // Whatever follows on the same line can hold another picture.
      if (image[4]!.trim()) lines.splice(index + 1, 0, image[4]!);
      continue;
    }
    plain.push(line);
  }
  flush();
  return (
    <div className="lesson-text" dir="auto">
      {blocks}
    </div>
  );
}
