import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

const SHORTCUT_GROUPS = [
  {
    title: 'Feed Navigation',
    items: [
      { keys: ['j'], description: 'Move selection down' },
      { keys: ['k'], description: 'Move selection up' },
      { keys: ['o', 'Enter'], description: 'Open selected signal in Reader' },
    ],
  },
  {
    title: 'Quick Triage',
    items: [
      { keys: ['m'], description: 'Toggle read / unread on selected signal' },
      { keys: ['b'], description: 'Toggle bookmark on selected signal' },
    ],
  },
  {
    title: 'Search & Help',
    items: [
      { keys: ['/'], description: 'Focus search input' },
      { keys: ['?'], description: 'Open or close this shortcuts sheet' },
      { keys: ['Esc'], description: 'Clear focus or close modal' },
    ],
  },
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-semibold">Keyboard shortcuts</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-elevated hover:text-ink"
            aria-label="Close shortcuts modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                {group.title}
              </h3>
              <ul className="mt-2 space-y-2">
                {group.items.map((item) => (
                  <li
                    key={item.description}
                    className="flex items-center justify-between gap-4 text-xs"
                  >
                    <span className="text-ink">{item.description}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k, idx) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          {idx > 0 && <span className="text-[10px] text-muted">or</span>}
                          <kbd className="rounded border border-line bg-elevated px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink shadow-sm">
                            {k}
                          </kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <p className="mt-4 border-t border-line pt-3 text-[11px] text-muted">
          Shortcuts are active on the Radar feed whenever no text input is focused. Read and
          bookmark triage actions require Admin sign-in.
        </p>
      </div>
    </div>
  );
}
