import type { ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  hash: <path d="M7.2 3 5.4 17M14.6 3l-1.8 14M3.2 7.6h14M2.6 12.6h14" />,
  plus: <path d="M10 3.8v12.4M3.8 10h12.4" />,
  search: (
    <>
      <circle cx="8.8" cy="8.8" r="5.3" />
      <path d="m12.9 12.9 3.9 3.9" />
    </>
  ),
  compose: (
    <>
      <path d="M13.6 3.3a1.8 1.8 0 0 1 2.6 0l.5.5a1.8 1.8 0 0 1 0 2.6l-8.3 8.3L4 15.6l.9-4.4 8.7-7.9Z" />
      <path d="m12.4 4.8 2.8 2.8" />
    </>
  ),
  threads: (
    <path d="M3.5 5.2A2.2 2.2 0 0 1 5.7 3h8.6a2.2 2.2 0 0 1 2.2 2.2v5.1a2.2 2.2 0 0 1-2.2 2.2H9.4l-3.9 3v-3H5.7a2.2 2.2 0 0 1-2.2-2.2V5.2Z" />
  ),
  chevron: <path d="M5 7.5 10 12.5 15 7.5" />,
  users: (
    <>
      <circle cx="7.3" cy="6.6" r="2.8" />
      <path d="M2.4 16.2c0-2.7 2.2-4.4 4.9-4.4s4.9 1.7 4.9 4.4" />
      <path d="M13.2 4.1a2.8 2.8 0 0 1 0 5.1M14.3 12.2c2 .5 3.3 1.9 3.3 4" />
    </>
  ),
  gear: (
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 2.6v2M10 15.4v2M2.6 10h2M15.4 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M15.2 4.8l-1.4 1.4M6.2 13.8l-1.4 1.4" />
    </>
  ),
  bell: (
    <>
      <path d="M5.2 8.4a4.8 4.8 0 0 1 9.6 0c0 4 1.7 5.2 1.7 5.2h-13s1.7-1.2 1.7-5.2Z" />
      <path d="M8.4 16.2a1.8 1.8 0 0 0 3.2 0" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="14" height="10" rx="1.6" />
      <path d="m3.6 6 6.4 5 6.4-5" />
    </>
  ),
  book: (
    <>
      <path d="M3.5 4.6c2.5-1 5.4-1 6.5 0 1.1-1 4-1 6.5 0v11c-2.5-1-5.4-1-6.5 0-1.1-1-4-1-6.5 0v-11Z" />
      <path d="M10 4.6v11" />
    </>
  ),
  inbox: (
    <>
      <path d="M3 5.5h14v9H3z" />
      <path d="M3 11h4l1 2h4l1-2h4" />
    </>
  ),
  close: <path d="m5 5 10 10M15 5 5 15" />,
  send: (
    <>
      <path d="M3.2 9.7 16.4 3.6c.6-.3 1.2.3.9.9l-6.1 13.2c-.3.7-1.3.7-1.6 0l-2-4.6-4.4-1.8c-.8-.3-.8-1.3 0-1.6Z" />
      <path d="m7.6 11.1 4.7-4.7" />
    </>
  ),
  paperclip: <path d="M13.9 5.9 6.8 13a2.3 2.3 0 0 0 3.3 3.3l7.1-7.1a4 4 0 0 0-5.7-5.7L5 10a5.7 5.7 0 0 0 8 8l5.3-5.3" transform="translate(-1.8 -1.6) scale(.92)" />,
  smile: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M7.2 8.1h.01M12.8 8.1h.01" strokeWidth="2.1" />
      <path d="M6.9 11.4a3.6 3.6 0 0 0 6.2 0" />
    </>
  ),
  at: (
    <>
      <circle cx="10" cy="10" r="2.9" />
      <path d="M12.9 10v1.3a2.4 2.4 0 0 0 4.7.5V10a7.6 7.6 0 1 0-3 6.1" />
    </>
  ),
  mic: (
    <>
      <rect x="7.6" y="2.6" width="4.8" height="8.4" rx="2.4" />
      <path d="M4.8 9.4a5.2 5.2 0 0 0 10.4 0M10 14.6v2.8M7.2 17.4h5.6" />
    </>
  ),
  video: (
    <>
      <rect x="2.6" y="5.5" width="10" height="9" rx="1.6" />
      <path d="m12.6 8.8 4.8-2.6v7.6l-4.8-2.6" />
    </>
  ),
  link: (
    <>
      <path d="M8.2 11.8 11.8 8.2M7 13.5l-1 .9a2.9 2.9 0 0 1-4-4l2.4-2.4a2.9 2.9 0 0 1 4 0M13 6.5l1-.9a2.9 2.9 0 0 1 4 4l-2.4 2.4a2.9 2.9 0 0 1-4 0" />
    </>
  ),
  list: (
    <>
      <path d="M8 5.5h9M8 10h9M8 14.5h9" />
      <path d="M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01" strokeWidth="2.2" />
    </>
  ),
  code: <path d="m7 6.5-3.5 3.5L7 13.5M13 6.5l3.5 3.5L13 13.5" />,
  edit: (
    <>
      <path d="M4 16.2 4.9 13l8.2-8.2 2.7 2.7L7.6 15.7 4 16.2Z" />
      <path d="m11.9 5.9 2.7 2.7" />
    </>
  ),
  copy: (
    <>
      <rect x="7" y="7" width="9" height="9" rx="1.5" />
      <path d="M13 7V4.5H4.5v8.5H7" />
    </>
  ),
  star: <path d="m10 2.8 2.2 4.5 4.9.7-3.6 3.5.9 4.9-4.4-2.3-4.4 2.3.9-4.9L2.9 8l4.9-.7L10 2.8Z" />,
  pin: (
    <path d="M8 3h4l-.7 5 2.7 2.5H6l2.7-2.5L8 3ZM10 10.5V17" />
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="14" height="12" rx="1.6" />
      <path d="M3 8.5h14M7 3v4M13 3v4" />
    </>
  ),
  clock: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4.5l3 1.8" />
    </>
  ),
  codeblock: (
    <>
      <rect x="3" y="4.5" width="14" height="11" rx="2" />
      <path d="m7.5 8 2 2-2 2M11.5 12h2" />
    </>
  ),
  file: (
    <>
      <path d="M5 2.8h6.2L15 6.6v10.6H5z" />
      <path d="M11.2 2.8v3.8H15" />
    </>
  ),
  globe: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M3.2 10h13.6M10 3a12 12 0 0 1 0 14M10 3a12 12 0 0 0 0 14" />
    </>
  ),
  trash: (
    <>
      <path d="M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5 6.2 17h7.6l.7-11.5" />
      <path d="M8.5 8.5v5M11.5 8.5v5" />
    </>
  ),
  refresh: <path d="M16 7.5A6.5 6.5 0 1 0 16.2 12M16 3.5v4h4" />,
  check: <path d="M4 10.5 8 14.5 16 5.5" />,
  warn: (
    <>
      <path d="M10 3 18 16H2L10 3Z" />
      <path d="M10 8v3.5M10 14v.1" strokeWidth="1.9" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="9" width="11" height="7.5" rx="1.5" />
      <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
    </>
  ),
  play: <path d="M6.5 4.5 15 10l-8.5 5.5v-11Z" />,
  more: <path d="M10 4.2h.01M10 10h.01M10 15.8h.01" strokeWidth="2.4" />,
  logout: (
    <>
      <path d="M12 3.5H4.5v13H12" />
      <path d="M8 10h9M14 7l3 3-3 3" />
    </>
  ),
  download: (
    <>
      <path d="M10 3v9M6.5 8.5 10 12l3.5-3.5" />
      <path d="M4 14v2.5h12V14" />
    </>
  ),
  spark: <path d="M10 2.5 11.7 7l4.8 1.5-4.3 3-.4 4.9-3.3-3.2-4.9.8 2.6-4.2L4.6 5l5 1 1.1-3.5Z" />,
  headphones: (
    <>
      <path d="M3.5 13v-2.5a6.5 6.5 0 0 1 13 0V13" />
      <rect x="2.8" y="11.6" width="3.4" height="5" rx="1.2" />
      <rect x="13.8" y="11.6" width="3.4" height="5" rx="1.2" />
    </>
  ),
  'mic-off': (
    <>
      <path d="M12.6 8.4V5.2a2.6 2.6 0 0 0-5-1M7.4 7.6v1.4a2.6 2.6 0 0 0 4.3 2" />
      <path d="M4.6 9.6a5.4 5.4 0 0 0 8.7 4.3M15.4 9.6a5.4 5.4 0 0 1-.4 2M10 15v2.6M3 3l14 14" />
    </>
  ),
  'video-off': (
    <>
      <path d="M8.2 5.4H11a2 2 0 0 1 2 2v2.8m0 3.2a2 2 0 0 1-2 1.2H4.6a2 2 0 0 1-2-2V7.4a2 2 0 0 1 1.4-1.9" />
      <path d="m13 8.6 4.4-2.4v7.6L13 11.4M3 3l14 14" />
    </>
  ),
  screen: (
    <>
      <rect x="2.4" y="3.4" width="15.2" height="10.2" rx="1.6" />
      <path d="M7 17h6M10 13.6V17M10 10.6V6.4M7.9 8.4 10 6.4l2.1 2" />
    </>
  ),
  'phone-off': <path d="M3.2 11.6c4-3.4 9.6-3.4 13.6 0l-1.3 2.2-3.1-.9-.4-2a8 8 0 0 0-3.9 0l-.4 2-3.1.9-1.4-2.2Z" />,
  expand: <path d="M3.5 8V3.5H8M12 3.5h4.5V8M16.5 12v4.5H12M8 16.5H3.5V12" />,
};

export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      className={`ico ${className}`}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name] ?? null}
    </svg>
  );
}
