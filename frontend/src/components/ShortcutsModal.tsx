import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();

  const shortcutGroups = [
    {
      title: t('shortcuts.groupNavigation'),
      items: [
        { keys: ['j'], description: t('shortcuts.moveDown') },
        { keys: ['k'], description: t('shortcuts.moveUp') },
        { keys: ['o', 'Enter'], description: t('shortcuts.openSelected') },
      ],
    },
    {
      title: t('shortcuts.groupTriage'),
      items: [
        { keys: ['m'], description: t('shortcuts.toggleRead') },
        { keys: ['b'], description: t('shortcuts.toggleBookmark') },
      ],
    },
    {
      title: t('shortcuts.groupSearchHelp'),
      items: [
        { keys: ['/'], description: t('shortcuts.focusSearch') },
        { keys: ['['], description: t('shortcuts.toggleSidebar') },
        { keys: ['?'], description: t('shortcuts.toggleModal') },
        { keys: ['Esc'], description: t('shortcuts.clearFocus') },
      ],
    },
  ];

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('shortcuts.title')}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-ink" />
            <h2 className="text-base font-bold tracking-tight text-ink">{t('shortcuts.title')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('shortcuts.closeAria')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          {shortcutGroups.map((group) => (
            <div key={group.title}>
              <h3 className="text-xs font-semibold text-muted">{group.title}</h3>
              <ul className="mt-2 space-y-2">
                {group.items.map((item) => (
                  <li
                    key={item.description}
                    className="flex items-center justify-between gap-4 text-sm"
                  >
                    <span className="text-ink">{item.description}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {item.keys.map((k, idx) => (
                        <span key={k} className="inline-flex items-center gap-1.5">
                          {idx > 0 && <span className="text-xs text-muted">{t('common.or')}</span>}
                          <kbd className="rounded-md border border-line bg-elevated px-2 py-0.5 font-mono text-xs font-medium text-ink">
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

        <p className="mt-5 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          {t('shortcuts.footer')}
        </p>
      </div>
    </div>
  );
}
