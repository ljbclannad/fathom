import React, { useEffect, useRef, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { cn } from '../lib/utils';
import { Input, Kbd } from './ui';

export const POPULAR_SEARCH_KEYWORDS = [
  'MCP',
  'Claude Code',
  'Agent',
  'DeepSeek',
  'Rust',
  'RAG',
] as const;

export function SearchBox({
  value,
  onChange,
  inputRef,
  placeholder,
  showShortcutHint = false,
  containerClassName,
  inputClassName,
}: {
  value: string;
  onChange: (next: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  placeholder: string;
  showShortcutHint?: boolean;
  containerClassName?: string;
  inputClassName?: string;
}) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);

  const showSuggestions = focused && value.trim().length === 0;

  useEffect(() => {
    if (!focused) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [focused]);

  const setMergedRef = (el: HTMLInputElement | null) => {
    localInputRef.current = el;
    if (inputRef) {
      inputRef.current = el;
    }
  };

  const handleClear = () => {
    onChange('');
    localInputRef.current?.focus();
  };

  const handleSelectKeyword = (keyword: string) => {
    onChange(keyword);
    setFocused(false);
  };

  return (
    <div ref={rootRef} className={cn('relative', containerClassName)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={setMergedRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setFocused(false);
            e.currentTarget.blur();
          }
        }}
        placeholder={placeholder}
        className={cn(
          'bg-muted/50 pl-8 pr-8 text-xs focus-visible:bg-background [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden',
          inputClassName,
        )}
      />

      {value ? (
        <button
          type="button"
          onClick={handleClear}
          className="absolute right-1.5 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
          aria-label={t('common.clear')}
          title={t('common.clear')}
        >
          <X className="size-3.5" />
        </button>
      ) : showShortcutHint ? (
        <Kbd className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2">/</Kbd>
      ) : null}

      {showSuggestions && (
        <div
          role="listbox"
          aria-label={t('feed.hotKeywordsAria')}
          data-testid="search-suggestions-popover"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-md"
        >
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Sparkles className="size-3 shrink-0 opacity-80" aria-hidden="true" />
            <span>{t('feed.hotKeywordsLabel')}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {POPULAR_SEARCH_KEYWORDS.map((keyword) => (
              <button
                key={keyword}
                type="button"
                role="option"
                aria-selected={false}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelectKeyword(keyword)}
                className="inline-flex h-6 items-center rounded-full border border-border/80 bg-muted/40 px-2.5 font-mono text-[11px] font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-accent hover:text-accent-foreground"
              >
                {keyword}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
