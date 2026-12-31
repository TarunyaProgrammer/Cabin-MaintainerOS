import React from 'react';
import { HashRouter as Router, Navigate, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './components/Layout';
import { Inbox } from './components/inbox/Inbox';
import { Dashboard } from './components/Dashboard';
import { ReviewQueue } from './components/ReviewQueue';
import { Repositories } from './components/Repositories';
import { History } from './components/History';
import { Settings } from './components/Settings';
import { ReviewPage } from './components/ReviewPage';
import { Contributors } from './components/contributors/Contributors';
import { AutomationPage } from './components/automation/AutomationPage';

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
            <Route path="/" element={<Navigate to="/inbox" replace />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/dashboard" element={<Dashboard />} />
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
