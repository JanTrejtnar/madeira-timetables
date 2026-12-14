import { Icon } from './Icons';

/** Ko-fi cup, inlined (no embed script, no third-party request); takes the colour of the text around it. */
function KofiCup({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M3 9h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Z" />
      <path d="M17 10.5h1.5a2.5 2.5 0 0 1 0 5H17" />
      <path d="M10 17.2c-1.9-1.3-2.9-2.2-2.9-3.4a1.6 1.6 0 0 1 2.9-.9 1.6 1.6 0 0 1 2.9.9c0 1.2-1 2.1-2.9 3.4Z" fill="currentColor" stroke="none" />
      <path d="M7 3.5v2M10 3v2.5M13 3.5v2" />
    </svg>
  );
}

export const KOFI_URL = 'https://ko-fi.com/jantrejtnar';

/**
 * A quiet "support the project" link to Ko-fi. Two looks of the same link:
 * `card` – a bordered card (message + call to action), for the moment the app has just helped;
 * `line` – one small centred line for the page footer (message as plain text, the call to action is the link).
 */
export function KofiSupport({ message, ctaText, variant = 'card', className = '', testid = 'kofi' }: { message: string; ctaText: string; variant?: 'card' | 'line'; className?: string; testid?: string }) {
  const link = { href: KOFI_URL, target: '_blank', rel: 'noopener noreferrer', 'data-testid': testid } as const;
  if (variant === 'line') {
    return (
      <p className={`flex flex-wrap items-center justify-center gap-x-1.5 text-center text-xs text-slate-400 dark:text-slate-500 ${className}`}>
        <span>{message}</span>
        <a {...link} className="inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition-colors hover:text-sky-700 hover:decoration-sky-400 focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-400 dark:decoration-slate-600 dark:hover:text-sky-300">
          {ctaText}
        </a>
      </p>
    );
  }
  return (
    <a
      {...link}
      className={`group flex items-center gap-3 rounded-2xl border border-slate-200/70 bg-white p-3.5 transition-colors hover:border-sky-300 hover:bg-sky-50/60 focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700/70 dark:bg-slate-900 dark:hover:border-sky-700 dark:hover:bg-slate-800/70 ${className}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 transition-colors group-hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300 dark:group-hover:bg-sky-500/20">
        <KofiCup className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">{message}</span>
        <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-300">
          {ctaText}
          <Icon name="external" className="size-3" strokeWidth={2} />
        </span>
      </span>
    </a>
  );
}
