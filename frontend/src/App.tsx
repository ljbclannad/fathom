import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './lib/auth';
import { I18nProvider } from './lib/i18n';
import { ReadStateProvider } from './lib/readState';
import { ThemeProvider } from './lib/theme';
import { WorkbenchProvider } from './lib/workbench';
import { Layout } from './components/Layout';
import { RadarFeedPage } from './pages/RadarFeedPage';
import { ItemDetailPage } from './pages/ItemDetailPage';
import { SourcesPage } from './pages/SourcesPage';
import { LibraryPage } from './pages/LibraryPage';
import { DigestPage } from './pages/DigestPage';
import { WeeklyTopPage } from './pages/WeeklyTopPage';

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
                    <Routes>
                      <Route path="/" element={<RadarFeedPage />} />
                      <Route path="/items/:id" element={<ItemDetailPage />} />
                      <Route path="/sources" element={<SourcesPage />} />
                      <Route path="/library" element={<LibraryPage />} />
                      <Route path="/digest" element={<DigestPage />} />
                      <Route path="/weekly" element={<WeeklyTopPage />} />
                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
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
