import React, { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, Outlet } from 'react-router-dom';
import { Spinner } from './components/primitives/Spinner';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { PropertiesProvider } from './contexts/PropertiesContext';
import { OnboardingProvider } from './contexts/OnboardingContext';
import { OnboardingGate } from './components/OnboardingGate';

// Eagerly load Login page (needed for initial render)
import { Login } from './pages/Login';
import { ForgotPassword } from './pages/ForgotPassword';
import { ResetPassword } from './pages/ResetPassword';

// Lazy load all other pages (handling named exports)
const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const Properties = lazy(() => import('./pages/Properties').then(m => ({ default: m.Properties })));
const PropertyDetail = lazy(() => import('./pages/PropertyDetail').then(m => ({ default: m.PropertyDetail })));
const Tenants = lazy(() => import('./pages/Tenants').then(m => ({ default: m.Tenants })));
const Leases = lazy(() => import('./pages/Leases').then(m => ({ default: m.Leases })));
const Transactions = lazy(() => import('./pages/Transactions').then(m => ({ default: m.Transactions })));
const Reports = lazy(() => import('./pages/Reports').then(m => ({ default: m.Reports })));
const Events = lazy(() => import('./pages/Events').then(m => ({ default: m.Events })));
const Documents = lazy(() => import('./pages/Documents').then(m => ({ default: m.Documents })));
const Agent = lazy(() => import('./pages/Agent').then(m => ({ default: m.Agent })));
const Settings = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const Users = lazy(() => import('./pages/Users').then(m => ({ default: m.Users })));
const BankAccounts = lazy(() => import('./pages/admin/BankAccounts').then(m => ({ default: m.BankAccounts })));
const BankAccountRules = lazy(() => import('./pages/admin/BankAccountRules').then(m => ({ default: m.BankAccountRules })));
const PendingTransactions = lazy(() => import('./pages/admin/PendingTransactions').then(m => ({ default: m.PendingTransactions })));
const Onboarding = lazy(() => import('./pages/Onboarding').then(m => ({ default: m.Onboarding })));
const NotFound = lazy(() => import('./pages/NotFound').then(m => ({ default: m.NotFound })));

// Loading fallback component
const PageLoader: React.FC = () => (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '400px' }}>
    <Spinner />
  </div>
);

// Wrapper for lazy-loaded components
const LazyPage: React.FC<{ Component: React.LazyExoticComponent<React.ComponentType<any>> }> = ({ Component }) => (
  <Suspense fallback={<PageLoader />}>
    <Component />
  </Suspense>
);

// Wrapper component for protected routes with layout
const ProtectedLayout: React.FC = () => {
  return (
    <ProtectedRoute>
      <OnboardingProvider>
        <PropertiesProvider>
          <Layout>
            <OnboardingGate />
            <Outlet />
          </Layout>
        </PropertiesProvider>
      </OnboardingProvider>
    </ProtectedRoute>
  );
};

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <Login />,
  },
  {
    path: '/forgot-password',
    element: <ForgotPassword />,
  },
  {
    path: '/reset-password',
    element: <ResetPassword />,
  },
  {
    path: '/',
    element: <ProtectedLayout />,
    children: [
      {
        index: true,
        element: <Navigate to="/dashboard" replace />,
      },
      {
        path: 'dashboard',
        element: <LazyPage Component={Dashboard} />,
      },
      {
        path: 'onboarding',
        element: <LazyPage Component={Onboarding} />,
      },
      {
        path: 'properties',
        element: <LazyPage Component={Properties} />,
      },
      {
        path: 'properties/:id',
        element: <LazyPage Component={PropertyDetail} />,
      },
      {
        path: 'tenants',
        element: <LazyPage Component={Tenants} />,
      },
      {
        path: 'leases',
        element: <LazyPage Component={Leases} />,
      },
      {
        path: 'transactions',
        element: <LazyPage Component={Transactions} />,
      },
      {
        path: 'finances/reports',
        element: <LazyPage Component={Reports} />,
      },
      {
        path: 'events',
        element: <LazyPage Component={Events} />,
      },
      {
        path: 'documents',
        element: <LazyPage Component={Documents} />,
      },
      {
        path: 'agent',
        element: <LazyPage Component={Agent} />,
      },
      {
        path: 'settings',
        element: <LazyPage Component={Settings} />,
      },
      {
        path: 'users',
        element: <LazyPage Component={Users} />,
      },
      {
        path: 'admin/bank-accounts',
        element: <LazyPage Component={BankAccounts} />,
      },
      {
        path: 'admin/bank-accounts/:id/rules',
        element: <LazyPage Component={BankAccountRules} />,
      },
      {
        path: 'admin/pending-transactions',
        element: <LazyPage Component={PendingTransactions} />,
      },
    ],
  },
  {
    path: '*',
    element: <LazyPage Component={NotFound} />,
  },
]);
