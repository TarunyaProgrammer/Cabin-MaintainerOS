import React, { lazy } from 'react';
import { HashRouter as Router, Navigate, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './components/Layout';
import { Dashboard } from './components/dashboard/Dashboard';

const Inbox = lazy(() => import('./components/inbox/Inbox').then((m) => ({ default: m.Inbox })));
const Issues = lazy(() => import('./components/issues/Issues').then((m) => ({ default: m.Issues })));
const ReviewQueue = lazy(() => import('./components/ReviewQueue').then((m) => ({ default: m.ReviewQueue })));
const Repositories = lazy(() => import('./components/repos/Repositories').then((m) => ({ default: m.Repositories })));
const Contributors = lazy(() => import('./components/contributors/Contributors').then((m) => ({ default: m.Contributors })));
const AutomationPage = lazy(() => import('./components/automation/AutomationPage').then((m) => ({ default: m.AutomationPage })));
const History = lazy(() => import('./components/History').then((m) => ({ default: m.History })));
const Settings = lazy(() => import('./components/Settings').then((m) => ({ default: m.Settings })));
const ReviewPage = lazy(() => import('./components/ReviewPage').then((m) => ({ default: m.ReviewPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
});

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/issues/:owner?/:repo?/:number?" element={<Issues />} />
            <Route path="/queue" element={<ReviewQueue />} />
            <Route path="/contributors" element={<Contributors />} />
            <Route path="/repos" element={<Repositories />} />
            <Route path="/history" element={<History />} />
            <Route path="/automation" element={<AutomationPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/review/:owner/:repo/:prNumber" element={<ReviewPage />} />
          </Route>
        </Routes>
      </Router>
    </QueryClientProvider>
  );
};
