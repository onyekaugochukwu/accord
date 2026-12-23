import type { RefObject } from 'react';
import { Icon } from './Icon';
import { useI18n } from '../i18n';

export function MarkdownToolbar({
  textareaRef,
  value,
  onChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  function restoreSelection(element: HTMLTextAreaElement, start: number, end: number) {
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(start, end);
    });
  }

  // With nothing selected, the marks go in empty with the cursor between them. (Placeholder words such as
  // "strikethrough" used to be inserted, and a stray tap left them in the message.)
  function wrap(before: string, after: string, _placeholder?: string) {
    const element = textareaRef.current;
    if (!element) return;
    const start = element.selectionStart ?? value.length;
    const end = element.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    restoreSelection(element, start + before.length, start + before.length + selected.length);
  }

  function prefixLines(prefix: string) {
    const element = textareaRef.current;
    if (!element) return;
    const start = element.selectionStart ?? 0;
    const end = element.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || '';
    const next = selected
      .split('\n')
      .map((line) => `${prefix}${line}`)
      .join('\n');
    onChange(value.slice(0, start) + next + value.slice(end));
    requestAnimationFrame(() => element.focus());
  }

  function codeBlock() {
    const element = textareaRef.current;
    if (!element) return;
    const start = element.selectionStart ?? value.length;
    const end = element.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || 'code';
    const leading = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
    const before = `${leading}\`\`\`\n`;
    const after = `\n\`\`\`\n`;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    restoreSelection(element, start + before.length, start + before.length + selected.length);
  }

  const prevent = (event: React.MouseEvent) => event.preventDefault();

  return (
    <>
      <button type="button" className="tb bold" title={t('markdown.bold')} onMouseDown={prevent} onClick={() => wrap('**', '**')}>
        B
      </button>
      <button type="button" className="tb ital" title={t('markdown.italic')} onMouseDown={prevent} onClick={() => wrap('*', '*')}>
        I
      </button>
      <button type="button" className="tb strike" title={t('markdown.strike')} onMouseDown={prevent} onClick={() => wrap('~~', '~~')}>
        S
      </button>
      <span className="sep" />
      <button type="button" className="tb" title={t('markdown.link')} onMouseDown={prevent} onClick={() => wrap('[', '](https://)', 'link text')}>
        <Icon name="link" size={16} />
      </button>
      <button type="button" className="tb" title={t('markdown.bullet')} onMouseDown={prevent} onClick={() => prefixLines('- ')}>
        <Icon name="list" size={16} />
      </button>
      <button type="button" className="tb" title={t('markdown.inlineCode')} onMouseDown={prevent} onClick={() => wrap('`', '`', 'code')}>
        <Icon name="code" size={16} />
      </button>
      <button type="button" className="tb" title={t('markdown.codeBlock')} onMouseDown={prevent} onClick={codeBlock}>
        <Icon name="codeblock" size={17} />
      </button>
    </>
  );
}

/** Removes formatting marks a toolbar tap left empty (such as "~~~~"), outside code. */
export function dropEmptyMarks(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, index) => (index % 2 ? part : part.replace(/~~~~|(?<![*\w])\*\*\*\*(?![*\w])/g, '')))
    .join('');
}
