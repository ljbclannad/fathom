import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, FileText, Image as ImageIcon, Link2, Moon, Sun } from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import {
  buildWeeklyMarkdown,
  copyPngDataUrlToClipboard,
  downloadPngDataUrl,
  renderItemShareCardDataUrl,
  renderWeeklyPosterDataUrl,
  type PosterTheme,
} from '../lib/sharePoster';
import { useTheme } from '../lib/theme';
import { cn } from '../lib/utils';
import type { ItemCard, ItemDetail, WeeklyTopResponse } from '../types';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from './ui';

export type SharePosterDialogProps =
  | {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      mode: 'weekly';
      weekly: WeeklyTopResponse;
    }
  | {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      mode: 'item';
      item: ItemCard | ItemDetail;
    };

const PUBLIC_ORIGIN = 'https://radar.manbangbang.com';

export function SharePosterDialog(props: SharePosterDialogProps) {
  const { open, onOpenChange, mode } = props;
  const { locale, t } = useI18n();
  const { theme: appTheme } = useTheme();

  const [posterTheme, setPosterTheme] = useState<PosterTheme>(appTheme);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<'downloaded' | 'image' | 'md' | 'link' | null>(null);
  const [unsupportedHint, setUnsupportedHint] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  // Default poster theme to current app theme whenever dialog opens
  useEffect(() => {
    if (open) {
      setPosterTheme(appTheme);
      setFeedback(null);
      setUnsupportedHint(null);
    }
  }, [open, appTheme]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const weekly = mode === 'weekly' ? props.weekly : null;
  const item = mode === 'item' ? props.item : null;

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setRendering(true);
    setRenderError(null);

    const run = async () => {
      try {
        const url =
          mode === 'weekly' && weekly
            ? await renderWeeklyPosterDataUrl(weekly, { lang: locale, theme: posterTheme })
            : item
              ? await renderItemShareCardDataUrl(item, { lang: locale, theme: posterTheme })
              : null;

        if (!cancelled) {
          setDataUrl(url);
          setRendering(false);
        }
      } catch {
        if (!cancelled) {
          setDataUrl(null);
          setRenderError(t('share.renderFailed'));
          setRendering(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [open, mode, weekly, item, locale, posterTheme, t]);

  const flashFeedback = (kind: 'downloaded' | 'image' | 'md' | 'link') => {
    setFeedback(kind);
    setUnsupportedHint(null);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 1800);
  };

  const handleDownload = () => {
    if (!dataUrl) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename =
      mode === 'weekly'
        ? `fathom-weekly-top10-${dateStamp}-${posterTheme}.png`
        : `fathom-signal-${item?.id ?? 'card'}-${posterTheme}.png`;
    downloadPngDataUrl(dataUrl, filename);
    flashFeedback('downloaded');
  };

  const handleCopyImage = async () => {
    if (!dataUrl) return;
    const ok = await copyPngDataUrlToClipboard(dataUrl);
    if (ok) {
      flashFeedback('image');
    } else {
      setUnsupportedHint(t('share.copyImageUnsupported'));
    }
  };

  const handleCopyMarkdown = async () => {
    if (mode !== 'weekly' || !weekly) return;
    const md = buildWeeklyMarkdown(weekly, locale);
    const ok = await copyTextToClipboard(md);
    if (ok) flashFeedback('md');
  };

  const handleCopyLink = async () => {
    const url =
      mode === 'weekly'
        ? weekly?.pack
          ? `${PUBLIC_ORIGIN}/weekly?pack=${encodeURIComponent(weekly.pack)}`
          : `${PUBLIC_ORIGIN}/weekly`
        : item
          ? `${PUBLIC_ORIGIN}/items/${item.id}`
          : `${PUBLIC_ORIGIN}/weekly`;
    const ok = await copyTextToClipboard(url);
    if (ok) flashFeedback('link');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 overflow-hidden p-4 sm:p-6"
        closeLabel={t('common.close')}
      >
        <div className="flex flex-col gap-3 pr-7 sm:flex-row sm:items-start sm:justify-between">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <ImageIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
              <span>
                {mode === 'weekly' ? t('share.weeklyModalTitle') : t('share.itemModalTitle')}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {mode === 'weekly' ? t('share.weeklyModalDesc') : t('share.itemModalDesc')}
            </DialogDescription>
          </DialogHeader>

          {/* Instant Light / Dark Poster Theme Switcher */}
          <div
            role="group"
            aria-label={t('share.themeSwitchAria')}
            className="inline-flex h-8 w-fit shrink-0 items-center rounded-md border border-border bg-muted p-0.5"
          >
            <button
              type="button"
              onClick={() => setPosterTheme('light')}
              aria-pressed={posterTheme === 'light'}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                posterTheme === 'light'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Sun className="size-3.5" />
              <span>{t('share.themeLight')}</span>
            </button>
            <button
              type="button"
              onClick={() => setPosterTheme('dark')}
              aria-pressed={posterTheme === 'dark'}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium transition-[color,box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                posterTheme === 'dark'
                  ? 'bg-background text-foreground shadow-xs dark:bg-input/40'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Moon className="size-3.5" />
              <span>{t('share.themeDark')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Crisp Canvas PNG Preview */}
        <div className="fathom-scroll min-h-[260px] flex-1 overflow-y-auto rounded-lg border border-border bg-muted/40 p-3 sm:p-4">
          {rendering ? (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 py-10">
              <Skeleton className="h-[340px] w-full rounded-xl" />
              <p className="text-xs text-muted-foreground">{t('share.rendering')}</p>
            </div>
          ) : renderError ? (
            <div className="flex min-h-[220px] items-center justify-center text-center text-xs text-destructive">
              {renderError}
            </div>
          ) : dataUrl ? (
            <img
              src={dataUrl}
              alt={mode === 'weekly' ? t('share.previewAltWeekly') : t('share.previewAltItem')}
              data-testid="share-poster-preview-img"
              className="mx-auto block h-auto w-full max-w-[540px] rounded-xl shadow-sm"
            />
          ) : null}
        </div>

        {unsupportedHint && (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            {unsupportedHint}
          </p>
        )}

        {/* Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'weekly' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopyMarkdown()}
                className={cn(
                  'h-9 md:h-8',
                  feedback === 'md' &&
                    'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
                )}
              >
                {feedback === 'md' ? (
                  <Check className="size-3.5" />
                ) : (
                  <FileText className="size-3.5 text-muted-foreground" />
                )}
                <span>{feedback === 'md' ? t('common.copied') : t('share.copyMarkdown')}</span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyLink()}
              className={cn(
                'h-9 md:h-8',
                feedback === 'link' &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
              )}
            >
              {feedback === 'link' ? (
                <Check className="size-3.5" />
              ) : (
                <Link2 className="size-3.5 text-muted-foreground" />
              )}
              <span>{feedback === 'link' ? t('common.copied') : t('share.copyLink')}</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyImage()}
              disabled={!dataUrl || rendering}
              className={cn(
                'h-9 md:h-8',
                feedback === 'image' &&
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-700 dark:text-emerald-400',
              )}
            >
              {feedback === 'image' ? (
                <Check className="size-3.5" />
              ) : (
                <Copy className="size-3.5 text-muted-foreground" />
              )}
              <span>{feedback === 'image' ? t('share.imageCopied') : t('share.copyImage')}</span>
            </Button>

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleDownload}
              disabled={!dataUrl || rendering}
              className="h-9 md:h-8"
            >
              {feedback === 'downloaded' ? (
                <Check className="size-3.5" />
              ) : (
                <Download className="size-3.5" />
              )}
              <span>
                {feedback === 'downloaded' ? t('share.downloaded') : t('share.downloadPng')}
              </span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
