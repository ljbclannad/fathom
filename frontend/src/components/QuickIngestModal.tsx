import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Link2 } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { getPackLabel, STARTER_PACKS } from '../lib/packs';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Separator,
} from './ui';

const SELECT_CLASS =
  'flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm text-foreground shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';

export function QuickIngestModal({ onClose }: { onClose: () => void }) {
  const { locale, t } = useI18n();
  const [url, setUrl] = useState('');
  const [packCode, setPackCode] = useState('ai_agent');
  const [contentType, setContentType] = useState('');
  const queryClient = useQueryClient();
  const navigate = useNavigate();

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

  const errorMessage = mutation.error
    ? mutation.error instanceof Error
      ? mutation.error.message
      : t('ingest.failed')
    : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-md gap-4" closeLabel={t('common.close')}>
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Link2 className="size-4 text-muted-foreground" />
            <span>{t('ingest.modalTitle')}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t('ingest.modalDescBefore')}
            <code className="rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              SKILL.md
            </code>
            {t('ingest.modalDescAfter')}
          </DialogDescription>
        </DialogHeader>

        <Separator />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label
              className="block text-xs font-medium leading-none text-foreground"
              htmlFor="ingest-url"
            >
              {t('ingest.urlLabel')}
            </label>
            <Input
              id="ingest-url"
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (mutation.error) mutation.reset();
              }}
              placeholder={t('ingest.urlPlaceholder')}
              aria-invalid={Boolean(errorMessage)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium leading-none text-foreground"
                htmlFor="ingest-pack"
              >
                {t('ingest.packLabel')}
              </label>
              <select
                id="ingest-pack"
                value={packCode}
                onChange={(e) => setPackCode(e.target.value)}
                className={SELECT_CLASS}
              >
                {STARTER_PACKS.map((pack) => (
                  <option
                    key={pack.code}
                    value={pack.code}
                    className="bg-popover text-popover-foreground"
                  >
                    {getPackLabel(pack.code, locale)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium leading-none text-foreground"
                htmlFor="ingest-type"
              >
                {t('ingest.contentTypeLabel')}
              </label>
              <select
                id="ingest-type"
                value={contentType}
                onChange={(e) => setContentType(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="" className="bg-popover text-popover-foreground">
                  {t('ingest.autoDetect')}
                </option>
                <option value="skill" className="bg-popover text-popover-foreground">
                  {t('badge.type.skill')}
                </option>
                <option value="harness" className="bg-popover text-popover-foreground">
                  {t('badge.type.harness')}
                </option>
                <option value="agent" className="bg-popover text-popover-foreground">
                  {t('badge.type.agent')}
                </option>
                <option value="repo" className="bg-popover text-popover-foreground">
                  {t('badge.type.repo')}
                </option>
                <option value="article" className="bg-popover text-popover-foreground">
                  {t('badge.type.article')}
                </option>
              </select>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <DialogFooter className="pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={mutation.isPending}>
              {mutation.isPending ? t('ingest.submitting') : t('ingest.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
