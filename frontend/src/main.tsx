import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { api, type User } from "./api";
import { ErrorBoundary } from "./components/Ui";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { AccountSettings } from "./pages/AccountSettings";
import { AdminDashboard } from "./pages/AdminDashboard";
import { AuthPage } from "./pages/AuthPage";
import { CandidateWorkspace } from "./pages/CandidateWorkspace";
import { CheckOfferPage } from "./pages/CheckOfferPage";
import { IssuerDashboard } from "./pages/IssuerDashboard";
import { LandingPage } from "./pages/LandingPage";
import { ModeratorDashboard } from "./pages/ModeratorDashboard";
import { OfferDetailPage } from "./pages/OfferDetailPage";
import { OffersPage } from "./pages/OffersPage";
import { PayPassportPage } from "./pages/PayPassportPage";
import { PublicSharePage } from "./pages/PublicSharePage";
import { PublicVerifyPage } from "./pages/PublicVerifyPage";
import { ReportFraudPage } from "./pages/ReportFraudPage";
import { VerifierWorkspace } from "./pages/VerifierWorkspace";
import "./styles.css";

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
  return (
    <WorkspaceShell token={token} user={user} signOut={signOut}>
      <Routes>
        <Route
          path="/"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <CheckOfferPage token={token} />
            ) : (
              <Navigate to="/workspace" />
            )
          }
        />
        <Route
          path="/offers"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <OffersPage token={token} />
            ) : (
              <Navigate to="/workspace" />
            )
          }
        />
        <Route
          path="/offers/:offerId"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <OfferDetailPage token={token} />
            ) : (
              <Navigate to="/workspace" />
            )
          }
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
    </WorkspaceShell>
  );
}

function RootApp(): JSX.Element {
  const [session, setSession] = useState<{ token: string; user: User } | null>(null);
  useEffect(() => {
    let active = true;
    api<{ access_token: string }>("/auth/refresh", undefined, { method: "POST" })
      .then(async (answer) => {
        const user = await api<User>("/me", answer.access_token);
        if (active) setSession({ token: answer.access_token, user });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (session) {
    return (
      <AuthenticatedApp
        token={session.token}
        user={session.user}
        signOut={() => setSession(null)}
      />
    );
  }

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/login"
        element={<AuthPage onReady={(token, user) => setSession({ token, user })} />}
      />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
}

const client = new QueryClient();
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/verify/:publicId" element={<PublicVerifyPage />} />
          <Route path="/share/:token" element={<PublicSharePage />} />
          <Route path="*" element={<RootApp />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </ErrorBoundary>,
);
