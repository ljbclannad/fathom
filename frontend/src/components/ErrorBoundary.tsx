import React from 'react';
import { Home, RefreshCw } from 'lucide-react';
import { resolveInitialLocale, translateForLocale } from '../lib/i18n';
import { FathomMascot } from './FathomMascot';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[Fathom ErrorBoundary]', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.assign('/');
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const locale = resolveInitialLocale();
    const t = (key: Parameters<typeof translateForLocale>[1]) => translateForLocale(locale, key);
    const errorMessage = this.state.error?.message?.trim();

    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12 text-ink">
        <div className="w-full max-w-md rounded-card border border-line bg-surface p-8 text-center">
          <div className="flex justify-center">
            <FathomMascot variant="radar" size="md" />
          </div>

          <h1 className="mt-5 text-base font-bold tracking-tight text-ink">
            {t('errorBoundary.title')}
          </h1>

          <p className="mt-2 text-xs leading-relaxed text-muted">
            {t('errorBoundary.description')}
          </p>

          {errorMessage && (
            <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-rail px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-muted">
              {errorMessage}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-selected px-3.5 text-xs font-medium text-selected-ink transition-opacity hover:opacity-90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t('errorBoundary.reload')}</span>
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-canvas px-3 text-xs font-medium text-ink transition-colors hover:bg-elevated"
            >
              <Home className="h-3.5 w-3.5 text-muted" />
              <span>{t('errorBoundary.goHome')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
