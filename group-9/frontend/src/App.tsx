import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import AdminLayout, { AdminPlaceholder } from './features/admin/AdminLayout';
import BusinessVerificationPage from './features/admin/BusinessVerificationPage';
import PaymentsPage from './features/admin/PaymentsPage';
import AdminOverviewPage from './features/admin/AdminOverviewPage';
import BusinessesPage from './features/admin/BusinessesPage';
import BusinessDetailPage from './features/admin/BusinessDetailPage';
import DriversPage from './features/admin/DriversPage';
import EmailsPage from './features/admin/EmailsPage';
import CardPaymentsPage from './features/admin/CardPaymentsPage';
import PricingPage from './features/admin/PricingPage';
import TrackPage from './features/tracking/TrackPage';
import WalletsPage from './features/admin/WalletsPage';
import ApiUsagePage from './features/admin/ApiUsagePage';
import DriverAppPage from './features/driverapp/DriverAppPage';
import AuthPage from './features/auth/AuthPage';
import DashboardLayout from './features/dashboard/DashboardLayout';
import AerrandsPage from './features/dashboard/pages/AerrandsPage';
import ApiKeysPage from './features/dashboard/pages/ApiKeysPage';
import DocsPage from './features/dashboard/pages/DocsPage';
import LogsPage from './features/dashboard/pages/LogsPage';
import OverviewPage from './features/dashboard/pages/OverviewPage';
import SettingsPage from './features/dashboard/pages/SettingsPage';
import VerificationPage from './features/dashboard/pages/VerificationPage';
import WalletPage from './features/dashboard/pages/WalletPage';
import WebhooksPage from './features/dashboard/pages/WebhooksPage';
import ShowcasePage from './features/showcase/ShowcasePage';
import LandingPage from './pages/landing/LandingPage';

// Start each new page at the top (the landing page's #anchors still work).
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function AppRoutes() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<AuthPage initialMode="signin" />} />
        <Route path="/register" element={<AuthPage initialMode="register" />} />
        <Route path="/dashboard" element={<DashboardLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="api-keys" element={<ApiKeysPage />} />
          <Route path="webhooks" element={<WebhooksPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="docs" element={<DocsPage />} />
          <Route path="aerrands" element={<AerrandsPage />} />
          <Route path="wallet" element={<WalletPage />} />
          <Route path="verification" element={<VerificationPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        {/* Aerrand admin page. Sign-in uses the aerrand_admins collection. */}
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="verification" element={<BusinessVerificationPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="overview" element={<AdminOverviewPage />} />
          <Route path="businesses" element={<BusinessesPage />} />
          <Route path="businesses/:businessId" element={<BusinessDetailPage />} />
          <Route path="drivers" element={<DriversPage />} />
          <Route path="wallets" element={<WalletsPage />} />
          <Route path="api-usage" element={<ApiUsagePage />} />
          <Route path="emails" element={<EmailsPage />} />
          <Route path="pricing" element={<PricingPage />} />
          <Route path="card-payments" element={<CardPaymentsPage />} />
          <Route path="settings" element={<AdminPlaceholder title="Settings" />} />
        </Route>
        {/* Customer tracking page: the link every booking returns as tracking.public_url */}
        <Route path="/track/:errandId" element={<TrackPage />} />
        {/* Driver app: play one of the test drivers (needs an admin sign-in) */}
        <Route path="/driver" element={<DriverAppPage />} />
        {/* Live demo of the whole project (needs DEMO_MODE on the backend) */}
        <Route path="/showcase" element={<ShowcasePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
