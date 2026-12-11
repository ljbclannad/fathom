import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Search } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { getPackLabel, getPackShortLabel, STARTER_PACKS } from '../lib/packs';
import {
  ContentTypeBadge,
  ScoreDial,
  SecurityBadge,
  VerdictBadge,
} from '../components/Badges';
import { FathomMascot } from '../components/FathomMascot';

export function LibraryPage() {
  const { locale, t } = useI18n();
  const [pack, setPack] = useState('all');
  const [search, setSearch] = useState('');

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['library', { pack, search }],
    queryFn: () => api.listLibrary({ pack, q: search }),
  });

  const exportHref = api.libraryExportUrl({ pack, q: search });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-ink">{t('library.title')}</h2>
          <p className="mt-1 max-w-[70ch] text-xs leading-relaxed text-muted sm:text-sm">
            {t('library.subtitle')}
          </p>
        </div>

        <a
          href={exportHref}
          download
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-selected px-3.5 py-2 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{t('library.exportMarkdown')}</span>
        </a>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="relative sm:col-span-8">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('library.searchPlaceholder')}
            className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink outline-none focus:border-ink"
          />
        </div>
        <select
          value={pack}
          onChange={(e) => setPack(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-ink sm:col-span-4"
        >
          <option value="all">{t('library.allPacks')}</option>
          {STARTER_PACKS.map((p) => (
            <option key={p.code} value={p.code}>
              {getPackLabel(p.code, locale)}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-card border border-line bg-surface"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-10 text-center">
          <FathomMascot variant="reading" size="md" className="mx-auto" />
          <p className="mt-4 text-sm font-semibold tracking-tight text-ink">
            {t('library.emptyTitle')}
          </p>
          <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-muted">
            {t('library.emptyDesc')}
          </p>
          <Link
            to="/"
            className="mt-4 inline-block rounded-lg border border-line bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-elevated"
          >
            {t('library.browseRadar')}
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <article
              key={item.id}
              className="rounded-card border border-line bg-surface p-5 transition-colors hover:border-ink/25"
            >
              <div className="flex items-start gap-4">
                <ScoreDial score={item.analysis?.score} />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <VerdictBadge verdict={item.analysis?.verdict} />
                    <ContentTypeBadge type={item.contentType} />
                    <SecurityBadge
                      riskLevel={item.analysis?.securityReport?.risk_level}
                      hasSkillMd={item.analysis?.securityReport?.has_skill_md}
                    />
                    <span className="text-xs text-muted">
                      {getPackShortLabel(item.packCode, locale)}
                    </span>
                  </div>

                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={`/items/${item.id}`}
                      className="fathom-link text-base font-bold leading-snug tracking-tight text-ink"
                    >
                      {item.title}
                    </Link>
                    <a
                      href={item.canonicalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 rounded-lg border border-line p-1.5 text-muted hover:bg-elevated hover:text-ink"
                      title={t('feed.openCanonicalTitle')}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>

                  <p className="max-w-[74ch] text-sm leading-relaxed text-muted">
                    {item.analysis?.oneLiner || item.rawSummary}
                  </p>

                  {item.note.noteMarkdown && (
                    <div className="rounded-lg border border-line bg-rail p-3.5">
                      <div className="text-xs font-semibold text-muted">
                        {t('library.personalNote')}
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink">
                        {item.note.noteMarkdown}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
