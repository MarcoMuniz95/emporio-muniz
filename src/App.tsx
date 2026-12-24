import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { PermissionKey } from '@shared/constants';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { BrandingProvider, useBranding } from '@/contexts/BrandingContext';
import { ToastProvider } from '@/components/ToastProvider';
import { AppLayout } from '@/components/AppLayout';
import { LoginPage } from '@/pages/LoginPage';

const DashboardPage = lazy(() => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ProductsPage = lazy(() => import('@/pages/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const StockPage = lazy(() => import('@/pages/StockPage').then((m) => ({ default: m.StockPage })));
const ValidityPage = lazy(() => import('@/pages/ValidityPage').then((m) => ({ default: m.ValidityPage })));
const PdvPage = lazy(() => import('@/pages/PdvPage').then((m) => ({ default: m.PdvPage })));
const CustomersPage = lazy(() => import('@/pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const SuppliersPage = lazy(() => import('@/pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const PurchasesPage = lazy(() => import('@/pages/PurchasesPage').then((m) => ({ default: m.PurchasesPage })));
const FinancialPage = lazy(() => import('@/pages/FinancialPage').then((m) => ({ default: m.FinancialPage })));
const LoyaltyPage = lazy(() => import('@/pages/LoyaltyPage').then((m) => ({ default: m.LoyaltyPage })));
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const UsersPage = lazy(() => import('@/pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function PageLoader() {
  return (
    <div className="flex h-64 items-center justify-center text-sm font-medium text-brand-primary">
      Carregando módulo...
    </div>
  );
}

function ProtectedRoute({
  permission,
  children,
}: {
  permission?: PermissionKey | PermissionKey[];
  children: React.ReactNode;
}) {
  const { user, loading, hasPermission } = useAuth();
  const { branding } = useBranding();

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-brand-bg text-sm font-medium text-brand-primary">
        Carregando {branding.appName}...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (permission) {
    const allowed = Array.isArray(permission)
      ? permission.some((p) => hasPermission(p))
      : hasPermission(permission);
    if (!allowed) {
      return (
        <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-xs">
          <h2 className="text-lg font-bold text-red-800">Acesso Restrito</h2>
          <p className="mt-1 text-sm text-brand-text/75">
            Seu perfil de usuário não possui permissão para acessar este módulo.
          </p>
        </div>
      );
    }
  }

  return <Suspense fallback={<PageLoader />}>{children}</Suspense>;
}

function PublicOnlyLogin() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/" replace />;
  return <LoginPage />;
}

export function App() {
  return (
    <BrowserRouter>
      <BrandingProvider>
        <AuthProvider>
          <ToastProvider>
          <Routes>
            <Route path="/login" element={<PublicOnlyLogin />} />

            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route
                path="/"
                element={
                  <ProtectedRoute permission="dashboard.view">
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/pdv"
                element={
                  <ProtectedRoute permission="pdv.operate">
                    <PdvPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/produtos"
                element={
                  <ProtectedRoute permission="products.view">
                    <ProductsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/estoque"
                element={
                  <ProtectedRoute permission="stock.view">
                    <StockPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/validade"
                element={
                  <ProtectedRoute permission="validity.view">
                    <ValidityPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clientes"
                element={
                  <ProtectedRoute permission="customers.view">
                    <CustomersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/fornecedores"
                element={
                  <ProtectedRoute permission="suppliers.view">
                    <SuppliersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/compras"
                element={
                  <ProtectedRoute permission="purchases.view">
                    <PurchasesPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/financeiro"
                element={
                  <ProtectedRoute permission="financial.view">
                    <FinancialPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/fidelidade"
                element={
                  <ProtectedRoute permission="loyalty.view">
                    <LoyaltyPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/relatorios"
                element={
                  <ProtectedRoute permission="reports.view">
                    <ReportsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/usuarios"
                element={
                  <ProtectedRoute permission={['users.manage', 'audit.view']}>
                    <UsersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/configuracoes"
                element={
                  <ProtectedRoute permission="settings.manage">
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </ToastProvider>
        </AuthProvider>
      </BrandingProvider>
    </BrowserRouter>
  );
}

export default App;
