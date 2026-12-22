import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './lib/auth';
import { I18nProvider } from './lib/i18n';
import { ReadStateProvider } from './lib/readState';
import { ThemeProvider } from './lib/theme';
import { WorkbenchProvider } from './lib/workbench';
import { Layout } from './components/Layout';
import { Skeleton } from './components/ui';
import { RadarFeedPage } from './pages/RadarFeedPage';

const ItemDetailPage = lazy(() =>
  import('./pages/ItemDetailPage').then((m) => ({ default: m.ItemDetailPage })),
);
const SourcesPage = lazy(() =>
  import('./pages/SourcesPage').then((m) => ({ default: m.SourcesPage })),
);
const LibraryPage = lazy(() =>
  import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })),
);
const DigestPage = lazy(() =>
  import('./pages/DigestPage').then((m) => ({ default: m.DigestPage })),
);
const WeeklyTopPage = lazy(() =>
  import('./pages/WeeklyTopPage').then((m) => ({ default: m.WeeklyTopPage })),
);
const ModelsGuidePage = lazy(() =>
  import('./pages/ModelsGuidePage').then((m) => ({ default: m.ModelsGuidePage })),
);

function RoutePageFallback() {
  return (
    <div className="space-y-4 py-2" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="space-y-3 pt-2">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3 * 60 * 1000,
      gcTime: 15 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <ThemeProvider>
          <AuthProvider>
            <ReadStateProvider>
              <BrowserRouter>
                <WorkbenchProvider>
                  <Layout>
                    <Suspense fallback={<RoutePageFallback />}>
                      <Routes>
                        <Route path="/" element={<RadarFeedPage />} />
                        <Route path="/items" element={<Navigate to="/" replace />} />
                        <Route path="/items/:id" element={<ItemDetailPage />} />
                        <Route path="/sources" element={<SourcesPage />} />
                        <Route path="/library" element={<LibraryPage />} />
                        <Route path="/digest" element={<DigestPage />} />
                        <Route path="/weekly" element={<WeeklyTopPage />} />
                        <Route path="/models" element={<ModelsGuidePage />} />
                        <Route path="*" element={<Navigate to="/" replace />} />
                      </Routes>
                    </Suspense>
                  </Layout>
                </WorkbenchProvider>
              </BrowserRouter>
            </ReadStateProvider>
          </AuthProvider>
        </ThemeProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
