// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RootApp } from "../App";
import { setSessionHint, type User } from "../api";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { AccountSettings } from "../pages/AccountSettings";
import { AdminDashboard } from "../pages/AdminDashboard";
import { AuthPage } from "../pages/AuthPage";
import { CandidateWorkspace } from "../pages/CandidateWorkspace";
import { CheckOfferPage } from "../pages/CheckOfferPage";
import { IssuerDashboard } from "../pages/IssuerDashboard";
import { LandingPage } from "../pages/LandingPage";
import { ModeratorDashboard } from "../pages/ModeratorDashboard";
import { OfferDetailPage } from "../pages/OfferDetailPage";
import { OffersPage } from "../pages/OffersPage";
import { PayPassportPage } from "../pages/PayPassportPage";
import { PublicSharePage } from "../pages/PublicSharePage";
import { PublicVerifyPage } from "../pages/PublicVerifyPage";
import { ReportFraudPage } from "../pages/ReportFraudPage";
import { VerifierWorkspace } from "../pages/VerifierWorkspace";

function renderWithQuery(ui: ReactNode, initialPath = "/"): ReturnType<typeof render> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

async function assertNoAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    rules: {
      // happy-dom does not compute CSS font/pixel colors reliably for color-contrast checks
      "color-contrast": { enabled: false },
    },
  });
  const formatted = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes)`);
  expect(formatted).toEqual([]);
}

describe("Frontend interactive DOM flows & WCAG accessibility audits", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("supports AuthPage mode switching, demo role quick-fill, password reveal, and strength meter", async () => {
    const user = userEvent.setup();
    const { container } = renderWithQuery(<AuthPage onReady={vi.fn()} />);

    await assertNoAxeViolations(container);

    // Switch to Create account tab
    await user.click(screen.getByRole("tab", { name: "Create account" }));
    expect(screen.getByRole("heading", { name: /create your offersecure workspace/i })).toBeTruthy();

    const pwInput = screen.getByLabelText("Password") as HTMLInputElement;
    await user.type(pwInput, "Short1");
    expect(screen.getByText(/needs at least 12 characters/i)).toBeTruthy();

    await user.clear(pwInput);
    await user.type(pwInput, "StrongPassphrase2026!");
    expect(screen.getByText(/excellent passphrase/i)).toBeTruthy();

    // Toggle password visibility
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(pwInput.type).toBe("text");

    // Expand demo helper and fill Alice credentials
    await user.click(screen.getByText("Explore pre-seeded demo roles"));
    await user.click(screen.getByRole("button", { name: "Candidate (Alice)" }));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("alice@example.test");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("demo-password-change-me");
  });

  it("filters stored offers in OffersPage by live text search and segmented trust status", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/offers")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-1111-1111-111111111111",
                filename: "acme-offer.pdf",
                public_id: "pub-acme",
                state: "VERIFIED",
                trust_level: "GREEN",
                risk_score: 0,
                created_at: new Date().toISOString(),
              },
              {
                id: "22222222-2222-2222-2222-222222222222",
                filename: "suspect.pdf",
                public_id: null,
                state: "FLAGGED",
                trust_level: "RED",
                risk_score: 85,
                created_at: new Date().toISOString(),
              },
            ],
            total: 2,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    });

    const candidateUser: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const { container } = renderWithQuery(
      <WorkspaceShell token="tok" user={candidateUser} signOut={vi.fn()}>
        <OffersPage token="tok" />
      </WorkspaceShell>,
    );

    await waitFor(() => expect(screen.getByText("acme-offer.pdf")).toBeTruthy());
    expect(screen.getByText("suspect.pdf")).toBeTruthy();
    await assertNoAxeViolations(container);

    // Filter by trust status "High risk"
    const highRiskBtn = screen.getByRole("button", { name: "High risk" });
    await user.click(highRiskBtn);
    expect(highRiskBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("acme-offer.pdf")).toBeNull();
    expect(screen.getByText("suspect.pdf")).toBeTruthy();

    // Reset filter and search by text
    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByLabelText("Filter stored offers"), "acme");
    expect(screen.getByText("acme-offer.pdf")).toBeTruthy();
    expect(screen.queryByText("suspect.pdf")).toBeNull();
  });

  it("passes axe-core WCAG accessibility checks across all public and role workspaces", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/verify/")) {
        return new Response(
          JSON.stringify({
            status: "ACTIVE",
            company: "Acme Corp",
            issue_date: "2026-11-29",
            identity: "Candidate identity hidden",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/issuer/company")) {
        return new Response(JSON.stringify({ company: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const hr: User = { id: "u2", email: "hr@acme.test", role: "HR_ADMIN" };
    const mod: User = { id: "u3", email: "moderator@example.test", role: "MODERATOR" };
    const admin: User = { id: "u4", email: "admin@example.test", role: "SYSTEM_ADMIN" };

    const views: Array<{ name: string; node: ReactNode; path?: string }> = [
      { name: "LandingPage", node: <LandingPage /> },
      {
        name: "PublicVerifyPage",
        path: "/verify/test-id",
        node: (
          <Routes>
            <Route path="/verify/:publicId" element={<PublicVerifyPage />} />
          </Routes>
        ),
      },
      {
        name: "CheckOfferPage",
        node: (
          <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
            <CheckOfferPage token="tok" />
          </WorkspaceShell>
        ),
      },
      {
        name: "PayPassportPage",
        node: (
          <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
            <PayPassportPage token="tok" />
          </WorkspaceShell>
        ),
      },
      {
        name: "ReportFraudPage",
        node: (
          <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
            <ReportFraudPage token="tok" />
          </WorkspaceShell>
        ),
      },
      {
        name: "IssuerDashboard",
        node: (
          <WorkspaceShell token="tok" user={hr} signOut={vi.fn()}>
            <IssuerDashboard token="tok" />
          </WorkspaceShell>
        ),
      },
      {
        name: "ModeratorDashboard",
        node: (
          <WorkspaceShell token="tok" user={mod} signOut={vi.fn()}>
            <ModeratorDashboard token="tok" user={mod} />
          </WorkspaceShell>
        ),
      },
      {
        name: "AdminDashboard",
        node: (
          <WorkspaceShell token="tok" user={admin} signOut={vi.fn()}>
            <AdminDashboard token="tok" />
          </WorkspaceShell>
        ),
      },
      {
        name: "AccountSettings",
        node: (
          <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
            <AccountSettings token="tok" user={candidate} onSignOut={vi.fn()} />
          </WorkspaceShell>
        ),
      },
    ];

    for (const view of views) {
      const { container, unmount } = renderWithQuery(view.node, view.path ?? "/");
      await waitFor(() => expect(container.textContent?.length).toBeGreaterThan(10));
      await assertNoAxeViolations(container);
      unmount();
    }
  });

  it("makes zero auth network requests on anonymous landing load and restores hinted sessions via GET /auth/session", async () => {
    window.localStorage.clear();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const { unmount } = renderWithQuery(<RootApp />, "/");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    expect(fetchSpy).not.toHaveBeenCalled();
    unmount();

    // Hinted session triggers GET /auth/session and cleans up gracefully when unauthenticated
    setSessionHint(true);
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    renderWithQuery(<RootApp />, "/");
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/auth/session");
    await waitFor(() => expect(window.localStorage.getItem("offersecure_session_hint")).toBeNull());
  });

  it("enforces WCAG 2.1 AA (>= 4.5:1) contrast across all foreground/background color tokens in styles.css", () => {
    const cssPath = path.resolve(__dirname, "../styles.css");
    const css = fs.readFileSync(cssPath, "utf8");
    const vars = new Map<string, string>();
    for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      vars.set(match[1], match[2]);
    }

    const luminance = (hex: string): number => {
      const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    const contrast = (fgHex: string, bgHex: string): number => {
      const l1 = luminance(fgHex);
      const l2 = luminance(bgHex);
      const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
      return (hi + 0.05) / (lo + 0.05);
    };

    const pairs: Array<[string, string]> = [
      ["--ink", "--canvas"],
      ["--ink", "--card"],
      ["--ink", "--surface-alt"],
      ["--ink-soft", "--canvas"],
      ["--ink-soft", "--card"],
      ["--ink-muted", "--canvas"],
      ["--ink-muted", "--card"],
      ["--ink-muted", "--surface-alt"],
      ["--brand", "--card"],
      ["--brand-dark", "--brand-soft"],
      ["--ok", "--ok-bg"],
      ["--warn", "--warn-bg"],
      ["--bad", "--bad-bg"],
    ];

    for (const [fg, bg] of pairs) {
      const fgHex = vars.get(fg);
      const bgHex = vars.get(bg);
      expect(fgHex, `Missing CSS var ${fg}`).toBeTruthy();
      expect(bgHex, `Missing CSS var ${bg}`).toBeTruthy();
      expect(contrast(fgHex!, bgHex!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast("#ffffff", vars.get("--brand")!)).toBeGreaterThanOrEqual(4.5);
  });

  it("renders OfferDetailPage, PublicSharePage, CandidateWorkspace, and VerifierWorkspace cleanly with dynamic document.title and axe checks", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/offers/offer-123/signals")) {
        return new Response(
          JSON.stringify({
            risk_score: 10,
            trust_level: "GREEN",
            signals: [{ name: "domain", level: "POSITIVE", evidence: "acme.com" }],
            reasons: ["Email domain matches a registered and verified company."],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/offers/offer-123")) {
        return new Response(
          JSON.stringify({
            id: "offer-123",
            filename: "acme-signed.pdf",
            public_id: "pub-123",
            state: "VERIFIED",
            trust_level: "GREEN",
            risk_score: 10,
            created_at: new Date().toISOString(),
            parsed: {
              employer: "Acme Corp",
              candidate_name: "Alice",
              designation: "Principal Security Engineer",
              base_minor: 280_000_000,
              currency: "INR",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/shares/share-tok-1")) {
        return new Response(
          JSON.stringify({
            fields: {
              currency: "INR",
              base: 240_000_000,
              bonus: { minimum_minor: 18_000_000, maximum_minor: 22_000_000 },
              equity: "Hidden by candidate",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/directory/summary")) {
        return new Response(
          JSON.stringify({
            verified_companies: [
              { id: "c1", name: "Acme Corp", domain: "acme.com", key_version: 2, created_at: new Date().toISOString() },
            ],
            blacklist_advisories: [
              {
                reference_id: "deadbeef1234",
                category: "fake recruiter",
                status: "BLACKLISTED",
                corroborated_reports: 2,
                decision_date: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/blacklist")) {
        return new Response(JSON.stringify({ matches: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    });

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const verifier: User = { id: "u2", email: "verifier@example.test", role: "VERIFIER" };

    // OfferDetailPage + RiskMeter aria-valuetext + dynamic document.title
    const detailView = renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <Routes>
          <Route path="/offers/:offerId" element={<OfferDetailPage token="tok" />} />
        </Routes>
      </WorkspaceShell>,
      "/offers/offer-123",
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Principal Security Engineer" })).toBeTruthy(),
    );
    expect(document.title).toContain("Principal Security Engineer");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toContain("10 out of 100");
    await assertNoAxeViolations(detailView.container);
    detailView.unmount();

    // PublicSharePage
    const shareView = renderWithQuery(
      <Routes>
        <Route path="/share/:token" element={<PublicSharePage />} />
      </Routes>,
      "/share/share-tok-1",
    );
    await waitFor(() => expect(screen.getByText("Hidden by candidate")).toBeTruthy());
    expect(document.title).toContain("Pay Passport Record");
    await assertNoAxeViolations(shareView.container);
    shareView.unmount();

    // CandidateWorkspace with EcosystemDirectory
    const candView = renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <CandidateWorkspace token="tok" user={candidate} />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByText("Acme Corp")).toBeTruthy());
    expect(screen.getByText(/fake recruiter/i)).toBeTruthy();
    await assertNoAxeViolations(candView.container);
    candView.unmount();

    // VerifierWorkspace lookup + EcosystemDirectory + Escape key closing mobile nav drawer
    const verView = renderWithQuery(
      <WorkspaceShell token="tok" user={verifier} signOut={vi.fn()}>
        <VerifierWorkspace token="tok" />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByText("Acme Corp")).toBeTruthy());
    await user.type(screen.getByLabelText("Company, recruiter, email, or phone"), "safe@acme.com");
    await user.click(screen.getByRole("button", { name: "Check restricted records" }));
    await waitFor(() => expect(screen.getByText(/no confirmed restricted record/i)).toBeTruthy());

    // Keyboard Escape closes mobile drawer and returns focus to toggle button
    const menuToggle = screen.getByRole("button", { name: "Menu" });
    await user.click(menuToggle);
    expect(menuToggle.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    expect(menuToggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menuToggle);

    await assertNoAxeViolations(verView.container);
    verView.unmount();
  });

  it("supports emergency compromise key rotation toggle in IssuerDashboard", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/issuer/company")) {
        return new Response(
          JSON.stringify({
            company: {
              id: "co-1",
              name: "Acme Corp",
              domain: "acme.com",
              domain_verified: true,
              key_revoked: false,
              key_version: 1,
              dns_txt_host: "_offersecure.acme.com",
              dns_txt_record: "offersecure-verify=tok",
              created_at: new Date().toISOString(),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/issuer/company/rotate-key")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { revoke_previous?: boolean };
        return new Response(
          JSON.stringify({ id: "co-1", key_version: 2, revoke_previous: Boolean(body.revoke_previous) }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const hr: User = { id: "u2", email: "hr@acme.test", role: "HR_ADMIN" };
    renderWithQuery(
      <WorkspaceShell token="tok" user={hr} signOut={vi.fn()}>
        <IssuerDashboard token="tok" />
      </WorkspaceShell>,
    );

    await waitFor(() => expect(screen.getByText("Acme Corp")).toBeTruthy());
    const checkbox = screen.getByLabelText(/revoke prior signing keys/i) as HTMLInputElement;
    await user.click(checkbox);
    expect(checkbox.checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Rotate signing key" }));

    await waitFor(() =>
      expect(screen.getByText(/emergency rotation complete/i)).toBeTruthy(),
    );
    const rotateCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/issuer/company/rotate-key"));
    expect(JSON.parse(String(rotateCall?.[1]?.body))).toEqual({ revoke_previous: true });
  });

  it("verifies WCAG 2.1 AA (>= 4.5:1) color contrast across all design system token pairs in styles.css", () => {
    const cssPath = path.resolve(process.cwd(), "frontend/src/styles.css");
    const css = fs.readFileSync(cssPath, "utf8");
    const tokens = new Map<string, string>();
    for (const match of css.matchAll(/(--[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      tokens.set(match[1], match[2]);
    }

    const luminance = (hex: string): number => {
      const rgb = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    };

    const contrast = (fgHex: string, bgHex: string): number => {
      const l1 = luminance(fgHex);
      const l2 = luminance(bgHex);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const pairs: Array<[string, string]> = [
      ["--ink", "--canvas"],
      ["--ink", "--card"],
      ["--ink-soft", "--canvas"],
      ["--ink-soft", "--card"],
      ["--ink-muted", "--canvas"],
      ["--ink-muted", "--card"],
      ["--brand", "--card"],
      ["--brand", "--brand-soft"],
      ["--ok", "--ok-bg"],
      ["--warn", "--warn-bg"],
      ["--bad", "--bad-bg"],
    ];

    for (const [fg, bg] of pairs) {
      const fgHex = tokens.get(fg);
      const bgHex = tokens.get(bg);
      expect(fgHex, `Missing CSS token ${fg}`).toBeDefined();
      expect(bgHex, `Missing CSS token ${bg}`).toBeDefined();
      expect(contrast(fgHex!, bgHex!), `Contrast ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast("#ffffff", tokens.get("--brand")!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", tokens.get("--brand-dark")!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", tokens.get("--bad")!)).toBeGreaterThanOrEqual(4.5);
  });
});
