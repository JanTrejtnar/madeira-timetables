export const KOFI_URL = 'https://ko-fi.com/jantrejtnar';

/** The Ko-fi cup, inlined (no script, image or font from a third party). */
function Cup({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8h14v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
      <path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17" />
      <path d="M10 16.2s-2.2-1.4-2.2-3a1.2 1.2 0 0 1 2.2-.6 1.2 1.2 0 0 1 2.2.6c0 1.6-2.2 3-2.2 3Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * A quiet donation prompt linking to Ko-fi: `card` (a bordered row with a message and a call to action, under a useful result) or
 * `fab` (a floating round button for a map), `icon` (a round header button, `message` = its label), `inline` (one small line, for the footer: `message` is the whole sentence and `ctaText` is not shown). No Ko-fi widget script is loaded.
 */
export function KofiSupport({ message, ctaText, variant = 'card', className = '' }: { message: string; ctaText?: string; variant?: 'card' | 'inline' | 'icon' | 'fab'; className?: string }) {
  if (variant === 'fab') {
    // floating on a map: a small round button, half transparent until hovered; `className` positions it
    return (
      <a
        href={KOFI_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={message}
        title={message}
        data-testid="kofi-fab"
        className={`flex size-10 items-center justify-center rounded-full bg-white/85 text-slate-500 shadow-md ring-1 ring-slate-200 backdrop-blur-sm transition hover:bg-white hover:text-sky-700 hover:ring-sky-300 dark:bg-slate-900/85 dark:text-slate-400 dark:ring-slate-700 dark:hover:bg-slate-900 dark:hover:text-sky-300 ${className}`}
      >
        <Cup className="size-5" />
      </a>
    );
  }
  if (variant === 'icon') {
    // header button: the message is its accessible name and tooltip
    return (
      <a
        href={KOFI_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={message}
        title={message}
        data-testid="kofi-header"
        className={`flex size-9 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-sky-700 dark:hover:bg-slate-800 dark:hover:text-sky-300 ${className}`}
      >
        <Cup className="size-5" />
      </a>
    );
  }
  if (variant === 'inline') {
    return (
      <a
        href={KOFI_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="kofi-footer"
        className={`inline-flex items-center justify-center gap-1.5 text-center text-xs text-slate-500 transition-colors hover:text-sky-700 dark:text-slate-400 dark:hover:text-sky-300 ${className}`}
      >
        <Cup className="size-3.5 shrink-0" />
        <span className="text-balance">{message}</span>
      </a>
    );
  }
  return (
    <a
      href={KOFI_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="kofi-card"
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 transition-colors hover:border-sky-300 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-sky-700 dark:hover:bg-slate-800 ${className}`}
    >
      <span className="min-w-0 flex-1 basis-48">{message}</span>
      {ctaText && (
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-300">
          <Cup />
          {ctaText}
        </span>
      )}
    </a>
  );
}
