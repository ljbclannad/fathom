import React from 'react';
import { Home, RefreshCw } from 'lucide-react';
import { resolveInitialLocale, translateForLocale } from '../lib/i18n';
import { FathomMascot } from './FathomMascot';
import { Button, Card, CardContent } from './ui';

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
      <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12 text-foreground">
        <Card className="w-full max-w-md gap-0 py-0 text-center shadow-xs">
          <CardContent className="p-8">
            <div className="flex justify-center">
              <FathomMascot variant="radar" size="md" />
            </div>

            <h1 className="mt-5 text-base font-semibold tracking-tight text-foreground">
              {t('errorBoundary.title')}
            </h1>

            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {t('errorBoundary.description')}
            </p>

            {errorMessage && (
              <div className="mt-4 overflow-x-auto rounded-md border border-border bg-muted/50 px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-muted-foreground">
                {errorMessage}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              <Button type="button" variant="default" size="sm" onClick={this.handleReload}>
                <RefreshCw className="size-3.5" />
                <span>{t('errorBoundary.reload')}</span>
              </Button>

              <Button type="button" variant="outline" size="sm" onClick={this.handleGoHome}>
                <Home className="size-3.5 text-muted-foreground" />
                <span>{t('errorBoundary.goHome')}</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }
}
