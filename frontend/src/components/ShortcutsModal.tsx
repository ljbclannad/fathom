import { Fragment } from 'react';
import { Keyboard } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Kbd,
  KbdGroup,
  Separator,
} from './ui';

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();

  const shortcutGroups = [
    {
      title: t('shortcuts.groupNavigation'),
      items: [
        { keys: ['j', '↓'], description: t('shortcuts.moveDown') },
        { keys: ['k', '↑'], description: t('shortcuts.moveUp') },
        { keys: ['o'], description: t('shortcuts.openOriginal') },
        { keys: ['Enter'], description: t('shortcuts.openSelected') },
      ],
    },
    {
      title: t('shortcuts.groupTriage'),
      items: [
        { keys: ['m'], description: t('shortcuts.toggleRead') },
        { keys: ['u'], description: t('shortcuts.toggleHideRead') },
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

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-w-md gap-0 overflow-hidden p-0"
        closeLabel={t('shortcuts.closeAria')}
      >
        <DialogHeader className="px-6 py-4 text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Keyboard className="size-4 text-muted-foreground" />
            <span>{t('shortcuts.title')}</span>
          </DialogTitle>
        </DialogHeader>

        <Separator />

        <div className="space-y-4 px-6 py-5">
          {shortcutGroups.map((group, groupIdx) => (
            <Fragment key={group.title}>
              {groupIdx > 0 && <Separator />}
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.title}
                </h3>
                <ul className="mt-2.5 space-y-2">
                  {group.items.map((item) => (
                    <li
                      key={item.description}
                      className="flex items-center justify-between gap-4 text-sm"
                    >
                      <span className="text-foreground">{item.description}</span>
                      <KbdGroup className="shrink-0 gap-1.5">
                        {item.keys.map((k, idx) => (
                          <Fragment key={k}>
                            {idx > 0 && (
                              <span className="text-[11px] text-muted-foreground">
                                {t('common.or')}
                              </span>
                            )}
                            <Kbd className="h-6 min-w-6 px-1.5 text-[11px] text-foreground">
                              {k}
                            </Kbd>
                          </Fragment>
                        ))}
                      </KbdGroup>
                    </li>
                  ))}
                </ul>
              </div>
            </Fragment>
          ))}
        </div>

        <Separator />

        <div className="bg-muted/40 px-6 py-3.5">
          <DialogDescription className="text-xs leading-relaxed">
            {t('shortcuts.footer')}
          </DialogDescription>
        </div>
      </DialogContent>
    </Dialog>
  );
}
