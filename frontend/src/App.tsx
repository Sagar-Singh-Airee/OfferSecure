import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import {
  authApi,
  getSessionHint,
  registerSessionLifecycle,
  setSessionHint,
  type User,
} from "./api";
import { ErrorBoundary, LoadingSkeleton } from "./components/Ui";
import { WorkspaceShell } from "./components/WorkspaceShell";

const AccountSettings = lazy(() =>
  import("./pages/AccountSettings").then((m) => ({ default: m.AccountSettings })),
);
const AdminDashboard = lazy(() =>
  import("./pages/AdminDashboard").then((m) => ({ default: m.AdminDashboard })),
);
const AuthPage = lazy(() =>
  import("./pages/AuthPage").then((m) => ({ default: m.AuthPage })),
);
const CandidateWorkspace = lazy(() =>
  import("./pages/CandidateWorkspace").then((m) => ({ default: m.CandidateWorkspace })),
);
const CheckOfferPage = lazy(() =>
  import("./pages/CheckOfferPage").then((m) => ({ default: m.CheckOfferPage })),
);
const IssuerDashboard = lazy(() =>
  import("./pages/IssuerDashboard").then((m) => ({ default: m.IssuerDashboard })),
);
const LandingPage = lazy(() =>
  import("./pages/LandingPage").then((m) => ({ default: m.LandingPage })),
);
const ModeratorDashboard = lazy(() =>
  import("./pages/ModeratorDashboard").then((m) => ({ default: m.ModeratorDashboard })),
);
const OfferDetailPage = lazy(() =>
  import("./pages/OfferDetailPage").then((m) => ({ default: m.OfferDetailPage })),
);
const OffersPage = lazy(() =>
  import("./pages/OffersPage").then((m) => ({ default: m.OffersPage })),
);
const PayPassportPage = lazy(() =>
  import("./pages/PayPassportPage").then((m) => ({ default: m.PayPassportPage })),
);
const PublicSharePage = lazy(() =>
  import("./pages/PublicSharePage").then((m) => ({ default: m.PublicSharePage })),
);
const PublicVerifyPage = lazy(() =>
  import("./pages/PublicVerifyPage").then((m) => ({ default: m.PublicVerifyPage })),
);
const ReportFraudPage = lazy(() =>
  import("./pages/ReportFraudPage").then((m) => ({ default: m.ReportFraudPage })),
);
const VerifierWorkspace = lazy(() =>
  import("./pages/VerifierWorkspace").then((m) => ({ default: m.VerifierWorkspace })),
);

function RouteFallback(): JSX.Element {
  return (
    <div className="workspace-main">
      <LoadingSkeleton count={3} label="Loading workspace…" />
    </div>
  );
}

function RoleScreen({ user, token }: { user: User; token: string }): JSX.Element {
  if (user.role === "MODERATOR" || user.role === "SYSTEM_ADMIN") {
    return <ModeratorDashboard token={token} user={user} />;
  }
  if (user.role === "HR_ADMIN") {
    return <IssuerDashboard token={token} />;
  }
  if (user.role === "VERIFIER") {
    return <VerifierWorkspace token={token} />;
  }
  return <CandidateWorkspace token={token} user={user} />;
}

function AuthenticatedApp({
  token,
  user,
  signOut,
}: {
  token: string;
  user: User;
  signOut: () => void;
}): JSX.Element {
  const canInspectOffers = user.role === "CANDIDATE" || user.role === "HR_ADMIN";

  return (
    <WorkspaceShell token={token} user={user} signOut={signOut}>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route
            path="/"
            element={canInspectOffers ? <CheckOfferPage token={token} /> : <Navigate to="/workspace" />}
          />
          <Route
            path="/offers"
            element={canInspectOffers ? <OffersPage token={token} /> : <Navigate to="/workspace" />}
          />
          <Route
            path="/offers/:offerId"
            element={canInspectOffers ? <OfferDetailPage token={token} /> : <Navigate to="/workspace" />}
          />
          <Route
            path="/passport"
            element={
              user.role === "CANDIDATE" ? <PayPassportPage token={token} /> : <Navigate to="/workspace" />
            }
          />
          <Route
            path="/report"
            element={
              user.role === "CANDIDATE" ? <ReportFraudPage token={token} /> : <Navigate to="/workspace" />
            }
          />
          <Route path="/workspace" element={<RoleScreen user={user} token={token} />} />
          <Route
            path="/admin"
            element={
              user.role === "SYSTEM_ADMIN" ? <AdminDashboard token={token} /> : <Navigate to="/workspace" />
            }
          />
          <Route
            path="/account"
            element={<AccountSettings token={token} user={user} onSignOut={signOut} />}
          />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Suspense>
    </WorkspaceShell>
  );
}

/**
 * Manages authenticated session state, silent refresh lifecycle registration,
 * and role-based route dispatch across workspace and public views.
 */
export function RootApp(): JSX.Element {
  const [session, setSession] = useState<{ token: string; user: User } | null>(null);

  const handleSignIn = useCallback((token: string, user: User): void => {
    setSessionHint(true);
    setSession({ token, user });
  }, []);

  const handleSignOut = useCallback((): void => {
    setSessionHint(false);
    setSession(null);
  }, []);

  useEffect(() => {
    registerSessionLifecycle({
      onRefreshed: (accessToken) => {
        setSession((current) => (current ? { ...current, token: accessToken } : current));
      },
      onExpired: handleSignOut,
    });
    return () => registerSessionLifecycle(null);
  }, [handleSignOut]);

  useEffect(() => {
    if (!getSessionHint()) {
      return;
    }
    const controller = new AbortController();
    authApi
      .session(controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) return;
        if (answer.authenticated && answer.access_token && answer.user) {
          setSession({ token: answer.access_token, user: answer.user });
        } else {
          setSessionHint(false);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (session) {
    return (
      <AuthenticatedApp
        token={session.token}
        user={session.user}
        signOut={handleSignOut}
      />
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<AuthPage onReady={handleSignIn} />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </Suspense>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

/**
 * Top-level application root providing error boundary, React Query cache, and client-side routing.
 */
export function App(): JSX.Element {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/verify/:publicId" element={<PublicVerifyPage />} />
              <Route path="/share/:token" element={<PublicSharePage />} />
              <Route path="*" element={<RootApp />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
