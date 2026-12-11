import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { getPackLabel, STARTER_PACKS } from '../lib/packs';

export function QuickIngestModal({ onClose }: { onClose: () => void }) {
  const { locale, t } = useI18n();
  const [url, setUrl] = useState('');
  const [packCode, setPackCode] = useState('ai_agent');
  const [contentType, setContentType] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const mutation = useMutation({
    mutationFn: () =>
      api.ingestUrl({
        url: url.trim(),
        packCode,
        contentType: contentType || undefined,
      }),
    onSuccess: (detail) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['packs'] });
      void queryClient.invalidateQueries({ queryKey: ['stats'] });
      onClose();
      navigate(`/items/${detail.id}`);
    },
  });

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
        aria-label={t('ingest.modalTitle')}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-ink">{t('ingest.modalTitle')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-muted hover:bg-elevated hover:text-ink"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {t('ingest.modalDescBefore')}
          <code className="rounded bg-elevated px-1 py-0.5 font-mono text-ink">SKILL.md</code>
          {t('ingest.modalDescAfter')}
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="mt-4 space-y-3.5"
        >
          <div>
            <label className="block text-xs font-medium text-muted" htmlFor="ingest-url">
              {t('ingest.urlLabel')}
            </label>
            <input
              id="ingest-url"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t('ingest.urlPlaceholder')}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-ink"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-pack">
                {t('ingest.packLabel')}
              </label>
              <select
                id="ingest-pack"
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-ink"
              >
                {STARTER_PACKS.map((pack) => (
                  <option key={pack.code} value={pack.code}>
                    {getPackLabel(pack.code, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted" htmlFor="ingest-type">
                {t('ingest.contentTypeLabel')}
              </label>
              <select
                id="ingest-type"
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-2 text-sm text-ink outline-none focus:border-ink"
              >
                <option value="">{t('ingest.autoDetect')}</option>
                <option value="skill">{t('badge.type.skill')}</option>
                <option value="harness">{t('badge.type.harness')}</option>
                <option value="agent">{t('badge.type.agent')}</option>
                <option value="repo">{t('badge.type.repo')}</option>
                <option value="article">{t('badge.type.article')}</option>
              </select>
            </div>
          </div>

          {mutation.error && (
            <p className="text-xs text-sem-red">
              {mutation.error instanceof Error ? mutation.error.message : t('ingest.failed')}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-ink"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="rounded-lg bg-selected px-4 py-1.5 text-xs font-medium text-selected-ink hover:opacity-90 disabled:opacity-50"
            >
              {mutation.isPending ? t('ingest.submitting') : t('ingest.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
