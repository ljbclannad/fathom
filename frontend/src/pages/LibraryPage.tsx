import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Loader2, LogIn, Search } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { buildItemLinkState } from '../lib/navigation';
import { usePageMeta } from '../lib/usePageMeta';
import { getPackLabel, getPackShortLabel, STARTER_PACKS } from '../lib/packs';
import { getLocalizedSummary, getLocalizedTitle } from '../lib/signals';
import { cn } from '../lib/utils';
import {
  ContentTypeBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { FathomMascot } from '../components/FathomMascot';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  Input,
  Skeleton,
} from '../components/ui';

const SELECT_CLASS =
  'flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';

export function LibraryPage() {
  const { isAuthenticated, checking, openLoginModal } = useAuth();
  const { locale, t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const itemLinkState = useMemo(
    () => buildItemLinkState(location.pathname, location.search),
    [location.pathname, location.search],
  );
  usePageMeta({
    title:
      locale === 'zh-CN'
        ? '我的收藏库 — Fathom'
        : 'My Signal Library — Fathom',
    description:
      locale === 'zh-CN'
        ? '管理个人收藏的 AI 工程信号、笔记与 Markdown 导出。'
        : 'Manage your bookmarked AI engineering signals, personal notes, and Markdown exports.',
    canonicalPath: '/library',
    robots: 'noindex, nofollow',
  });
  const [pack, setPack] = useState('all');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['library', { pack, search }],
    queryFn: () => api.listLibrary({ pack, q: search }),
    enabled: isAuthenticated,
  });

  const handleExportMarkdown = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      await api.downloadLibraryMarkdown({ pack, q: search });
    } catch {
      setExportError(t('library.exportError'));
    } finally {
      setExporting(false);
    }
  };

  if (!checking && !isAuthenticated) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">{t('library.title')}</h2>
          <p className="mt-1 max-w-[70ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t('library.subtitle')}
          </p>
        </div>

        <Card className="gap-0 py-0 text-center shadow-xs">
          <CardContent className="px-6 py-12">
            <div className="mx-auto flex max-w-md flex-col items-center">
              <FathomMascot variant="reading" size="lg" />
              <h3 className="mt-5 text-base font-semibold tracking-tight text-foreground">
                {t('library.guestTitle')}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {t('library.guestDesc')}
              </p>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={openLoginModal}
                className="mt-5 gap-2 px-4"
              >
                <LogIn className="size-3.5" />
                <span>{t('nav.signIn')}</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">{t('library.title')}</h2>
          <p className="mt-1 max-w-[70ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t('library.subtitle')}
          </p>
        </div>

        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={handleExportMarkdown}
          disabled={exporting || isLoading}
          className="shrink-0 px-3.5"
        >
          {exporting ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}
          <span>{exporting ? t('library.exporting') : t('library.exportMarkdown')}</span>
        </Button>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {exportError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-8">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('library.searchPlaceholder')}
            className="bg-card pl-9"
          />
        </div>
        <select
          value={pack}
          onChange={(e) => setPack(e.target.value)}
          className={cn(SELECT_CLASS, 'bg-card sm:col-span-4')}
        >
          <option value="all" className="bg-popover text-popover-foreground">
            {t('library.allPacks')}
          </option>
          {STARTER_PACKS.map((p) => (
            <option key={p.code} value={p.code} className="bg-popover text-popover-foreground">
              {getPackLabel(p.code, locale)}
            </option>
          ))}
        </select>
      </div>

      {checking || isLoading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <Card key={n} className="gap-0 p-5 shadow-xs">
              <div className="flex items-start gap-4">
                <Skeleton className="size-11 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex gap-2">
                    <Skeleton className="h-5 w-16" />
                    <Skeleton className="h-5 w-16" />
                    <Skeleton className="h-5 w-20" />
                  </div>
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card className="gap-0 p-10 text-center shadow-xs">
          <FathomMascot variant="reading" size="md" className="mx-auto" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-foreground">
            {t('library.emptyTitle')}
          </p>
          <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-muted-foreground">
            {t('library.emptyDesc')}
          </p>
          <div className="mt-4">
            <Link to="/" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
              {t('library.browseRadar')}
            </Link>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card
              key={item.id}
              onClick={() => {
                if (window.getSelection()?.toString()) return;
                navigate(`/items/${item.id}`, { state: itemLinkState });
              }}
              className="group cursor-pointer gap-0 p-5 shadow-xs transition-colors hover:border-foreground/25"
            >
              <div className="flex items-start gap-4">
                <ScoreDial score={item.analysis?.score} />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <VerdictBadge verdict={item.analysis?.verdict} />
                    <ContentTypeBadge type={item.contentType} />
                    <SecurityBadge
                      riskLevel={item.analysis?.securityReport?.risk_level}
                      hasSkillMd={item.analysis?.securityReport?.has_skill_md}
                    />
                    <Badge
                      variant="secondary"
                      className="h-5 border-border/60 px-1.5 py-0 text-[11px] font-normal text-muted-foreground"
                    >
                      {getPackShortLabel(item.packCode, locale)}
                    </Badge>
                  </div>

                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={`/items/${item.id}`}
                      state={itemLinkState}
                      onClick={(e) => e.stopPropagation()}
                      className="fathom-link text-base font-semibold leading-snug tracking-tight text-foreground group-hover:text-emerald-700 dark:group-hover:text-emerald-400"
                    >
                      {getLocalizedTitle(item, locale)}
                    </Link>
                    <a
                      href={item.canonicalUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className={cn(
                        buttonVariants({ variant: 'outline', size: 'icon-sm' }),
                        'size-7 shrink-0 text-muted-foreground hover:text-foreground',
                      )}
                      title={t('feed.openCanonicalTitle')}
                      aria-label={t('feed.openCanonicalTitle')}
                    >
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>

                  <p className="max-w-[74ch] text-sm leading-relaxed text-foreground/80">
                    {getLocalizedSummary(item, locale, 280)}
                  </p>

                  {item.note.noteMarkdown && (
                    <div className="rounded-md border border-border bg-muted/40 p-3.5">
                      <div className="text-xs font-semibold text-muted-foreground">
                        {t('library.personalNote')}
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground">
                        {item.note.noteMarkdown}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
