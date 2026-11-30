// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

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
    vi.unstubAllGlobals();
  });

  it("supports AuthPage mode switching via click and ArrowLeft/ArrowRight keys, demo quick-fill, password reveal, and strength meter", async () => {
    const user = userEvent.setup();
    const { container } = renderWithQuery(<AuthPage onReady={vi.fn()} />);

    await assertNoAxeViolations(container);
    const skipLink = container.querySelector('a.skip[href="#main-content"]');
    expect(skipLink).toBeTruthy();
    expect(container.querySelector('main#main-content[tabindex="-1"]')).toBeTruthy();

    // Keyboard ArrowRight switches tab cleanly from Sign in -> Create account
    const signInTab = screen.getByRole("tab", { name: "Sign in" });
    signInTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Create account" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { name: /create your offersecure workspace/i })).toBeTruthy();

    // ArrowLeft moves back to Sign in, then click back to Create account
    await user.keyboard("{ArrowLeft}");
    expect(signInTab.getAttribute("aria-selected")).toBe("true");
    await user.click(screen.getByRole("tab", { name: "Create account" }));

    const pwInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(pwInput.getAttribute("aria-describedby")).toBeTruthy();
    await user.type(pwInput, "Short1");
    expect(screen.getByText(/needs at least 12 characters/i)).toBeTruthy();

    await user.clear(pwInput);
    await user.type(pwInput, "StrongPassphrase2026!");
    expect(screen.getByText(/excellent passphrase/i)).toBeTruthy();

    // Toggle password visibility with aria-pressed state tracking
    const revealBtn = screen.getByRole("button", { name: "Show password" });
    expect(revealBtn.getAttribute("aria-pressed")).toBe("false");
    await user.click(revealBtn);
    expect(pwInput.type).toBe("text");
    expect(screen.getByRole("button", { name: "Hide password" }).getAttribute("aria-pressed")).toBe("true");

    // Expand demo helper and fill Alice credentials
    await user.click(screen.getByText("Explore pre-seeded demo roles"));
    await user.click(screen.getByRole("button", { name: "Candidate (Alice)" }));
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("alice@example.test");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("demo-password-change-me");
  });

  it("filters stored offers in OffersPage by live text search and segmented trust status, supports pagination, and quick inspect", async () => {
    const user = userEvent.setup();
    const twelveOffers = Array.from({ length: 11 }, (_, idx) => ({
      id: `33333333-3333-4333-8333-3333333333${String(idx).padStart(2, "0")}`,
      filename: `paged-offer-${idx + 1}.pdf`,
      public_id: null,
      state: "VERIFIED",
      trust_level: "GREEN" as const,
      risk_score: 0,
      created_at: new Date().toISOString(),
    }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith("/offers/11111111-1111-1111-1111-111111111111")) {
        return new Response(
          JSON.stringify({
            id: "11111111-1111-1111-1111-111111111111",
            filename: "acme-offer.pdf",
            public_id: "pub-acme",
            state: "VERIFIED",
            trust_level: "GREEN",
            risk_score: 0,
            created_at: new Date().toISOString(),
            parsed: { employer: "Acme Corp", base_minor: 240_000_000, currency: "INR" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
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
              ...twelveOffers,
            ],
            total: 13,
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

    // Quick inspect loads parsed summary inline
    await user.click(screen.getAllByRole("button", { name: "Quick inspect" })[0]);
    await waitFor(() => expect(screen.getByText(/parsed compensation & metadata/i)).toBeTruthy());

    // Pagination advances cleanly to page 2
    const pagination = screen.getByRole("navigation", { name: "Offers pagination" });
    expect(pagination).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByText("paged-offer-9.pdf")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Previous" }));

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
      const url = requestUrl(input);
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

  it("announces validation errors and verification progress via accessible alert/status live regions on CheckOfferPage", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith("/offers")) {
        return new Response(JSON.stringify({ id: "off-1", state: "PARSED" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/offers/off-1/verify")) {
        return new Response(
          JSON.stringify({
            risk_score: 15,
            trust_level: "YELLOW",
            reasons: ["Domain not yet in verified directory."],
            limit: "Signals are assistive only.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/offers/off-1/signals")) {
        return new Response(
          JSON.stringify({
            risk_score: 15,
            trust_level: "YELLOW",
            signals: [{ name: "domain", level: "RISK", evidence: "startup.example" }],
            reasons: ["Domain not yet in verified directory."],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    });

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const { container } = renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <CheckOfferPage token="tok" />
      </WorkspaceShell>,
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const bigFile = new File([new Uint8Array(5 * 1024 * 1024 + 10)], "huge.pdf", {
      type: "application/pdf",
    });
    await user.upload(fileInput, bigFile);
    await user.click(screen.getByRole("button", { name: /run risk assessment/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/5 MB/i);

    const okFile = new File(["%PDF-1.4\nEmployer: Startup\n"], "offer.pdf", {
      type: "application/pdf",
    });
    await user.upload(fileInput, okFile);
    await user.click(screen.getByRole("button", { name: /run risk assessment/i }));
    await waitFor(() => expect(screen.getByRole("progressbar")).toBeTruthy());
    expect(screen.getByRole("status").textContent).toMatch(/assessment complete/i);
    await assertNoAxeViolations(container);
  });

  it("renders OfferDetailPage, PublicSharePage, CandidateWorkspace, and VerifierWorkspace cleanly with dynamic document.title and axe checks", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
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
    expect(shareView.container.querySelector('a.skip[href="#main-content"]')).toBeTruthy();
    expect(shareView.container.querySelector('main#main-content[tabindex="-1"]')).toBeTruthy();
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
      const url = requestUrl(input);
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

  it("creates 6-field consent shares and revokes active disclosures in PayPassportPage", async () => {
    const user = userEvent.setup();
    const capturedPayloads: Array<{ fields: Array<{ name: string; mode: string }> }> = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith("/offers")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "off-1",
                filename: "acme.pdf",
                public_id: null,
                state: "VERIFIED",
                trust_level: "GREEN",
                risk_score: 0,
                created_at: new Date().toISOString(),
              },
              {
                id: "off-revoked",
                filename: "revoked-offer.pdf",
                public_id: "pub-rev",
                state: "REVOKED",
                trust_level: "GREEN",
                risk_score: 0,
                created_at: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shares") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "sh-1",
                recipient: "bank@lender.test",
                fields: { base: "RANGE", bonus: "HIDDEN" },
                view_count: 1,
                view_cap: 5,
                expires_at: new Date(Date.now() + 86_400_000).toISOString(),
                state: "ACTIVE",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shares") && init?.method === "POST") {
        capturedPayloads.push(
          JSON.parse(String(init.body)) as { fields: Array<{ name: string; mode: string }> },
        );
        return new Response(JSON.stringify({ id: "sh-2", share_token: "minted-tok-999" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/shares/sh-1") && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("{}", { status: 200 });
    });

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <PayPassportPage token="tok" />
      </WorkspaceShell>,
    );

    await waitFor(() => expect(screen.getByText("bank@lender.test")).toBeTruthy());
    const sourceSelect = screen.getByLabelText("Source offer") as HTMLSelectElement;
    expect(Array.from(sourceSelect.options).map((o) => o.value)).toEqual(["", "off-1"]);
    await user.selectOptions(sourceSelect, "off-1");
    await user.type(screen.getByLabelText("Recipient organization or email"), "talent@nimbus.test");
    await user.selectOptions(screen.getByLabelText("Equity / ESOP"), "EXACT");
    await user.selectOptions(screen.getByLabelText("Pay frequency"), "HIDDEN");
    await user.click(screen.getByRole("button", { name: "Create revocable link" }));

    await waitFor(() => expect(screen.getByText(/consent link minted/i)).toBeTruthy());
    expect(capturedPayloads).toHaveLength(1);
    expect(capturedPayloads[0].fields).toEqual(
      expect.arrayContaining([
        { name: "equity", mode: "EXACT" },
        { name: "frequency", mode: "HIDDEN" },
        { name: "joining_bonus", mode: "HIDDEN" },
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(screen.getByText(/access revoked immediately/i)).toBeTruthy());
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith("/shares/sh-1") && i?.method === "DELETE")).toBe(true);
  });

  it("enforces valid lifecycle transitions and aria-pressed queue state in ModeratorDashboard, plus session revocation and logout in AccountSettings", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith("/moderation/reports")) {
        return new Response(
          JSON.stringify({
            total: 1,
            items: [
              {
                id: "rep-11111111",
                category: "advance fee scam",
                status: "REPORTED",
                evidence_verified: false,
                evidence_hash: "abcdef123456",
                created_at: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/moderation/reports/rep-11111111")) {
        return new Response(
          JSON.stringify({
            id: "rep-11111111",
            category: "advance fee scam",
            status: "REPORTED",
            narrative: "Requested upfront deposit.",
            evidence: "UPI payment screenshot",
            evidence_hash: "abcdef123456",
            evidence_verified: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/moderation/reports/rep-11111111/transition")) {
        return new Response(
          JSON.stringify({ id: "rep-11111111", status: "UNDER_REVIEW", evidence_verified: true }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/me/sessions")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "sess-1234567890",
                created_at: new Date().toISOString(),
                expires_at: new Date(Date.now() + 86_400_000).toISOString(),
                revoked: false,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/me/sessions/sess-1234567890") && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/auth/logout") && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      return new Response("{}", { status: 200 });
    });

    const mod: User = { id: "u3", email: "mod@example.test", role: "MODERATOR" };
    const modView = renderWithQuery(
      <WorkspaceShell token="tok" user={mod} signOut={vi.fn()}>
        <ModeratorDashboard token="tok" user={mod} />
      </WorkspaceShell>,
    );

    const queueBtn = await screen.findByRole("button", { name: /advance fee scam/i });
    await user.click(queueBtn);
    expect(queueBtn.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(screen.getByText("UPI payment screenshot")).toBeTruthy());

    // Only legal REPORTED -> UNDER_REVIEW target is selectable
    const selectEl = screen.getByLabelText("Next lifecycle state") as HTMLSelectElement;
    expect(Array.from(selectEl.options).map((o) => o.value)).toEqual(["UNDER_REVIEW"]);

    await user.click(screen.getByLabelText(/mark submitted evidence as verified/i));
    await user.type(
      screen.getByLabelText(/moderator rationale/i),
      "Verified submitted screenshot and advancing to review.",
    );
    await user.click(screen.getByRole("button", { name: "Record moderation decision" }));
    await waitFor(() => expect(screen.getByText(/moved to UNDER_REVIEW/i)).toBeTruthy());
    modView.unmount();

    // AccountSettings session revocation & full server logout flow
    const onSignOut = vi.fn();
    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={onSignOut}>
        <AccountSettings token="tok" user={candidate} onSignOut={onSignOut} />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByText(/sess-1234567/i)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(screen.getByText(/session sess-123 revoked/i)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "Sign out of this browser" }));
    await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1));
    expect(fetchSpy.mock.calls.some(([u, i]) => String(u).endsWith("/auth/logout") && i?.method === "POST")).toBe(true);
  });

  it("verifies WCAG 2.1 AA (>= 4.5:1) color contrast across all design system token pairs in styles.css", () => {
    const cssPath = path.resolve(process.cwd(), "frontend/src/styles.css");
    const css = fs.readFileSync(cssPath, "utf8");
    const tokens = new Map<string, string>();
    for (const rawLine of css.split("\n")) {
      const line = rawLine.trim();
      if (!line.startsWith("--") || !line.includes(":")) continue;
      const colonIdx = line.indexOf(":");
      const name = line.slice(0, colonIdx).trim();
      const semiIdx = line.indexOf(";", colonIdx);
      const rawVal = semiIdx === -1 ? line.slice(colonIdx + 1) : line.slice(colonIdx + 1, semiIdx);
      const value = rawVal.trim();
      if (/^--[a-z-]+$/.test(name) && /^#[0-9a-fA-F]{6}$/.test(value)) {
        tokens.set(name, value);
      }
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
      ["--ink", "--surface-alt"],
      ["--ink-soft", "--canvas"],
      ["--ink-soft", "--card"],
      ["--ink-muted", "--canvas"],
      ["--ink-muted", "--card"],
      ["--ink-muted", "--surface-alt"],
      ["--brand", "--card"],
      ["--brand", "--brand-soft"],
      ["--brand-dark", "--brand-soft"],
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

  it("supports role updates, audit verification, and ConfirmModal company key revocation in AdminDashboard", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith("/admin/users")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                email: "candidate@example.test",
                role: "CANDIDATE",
                company_id: null,
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/admin/companies")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "22222222-2222-4222-8222-222222222222",
                name: "Acme Robotics",
                domain: "acme.test",
                domain_verified: true,
                key_revoked: false,
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/admin/users/11111111-1111-4111-8111-111111111111/role") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", role: "VERIFIER" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/admin/companies/22222222-2222-4222-8222-222222222222/revoke-key") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "22222222-2222-4222-8222-222222222222", status: "key_revoked" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/audit/verify")) {
        return new Response(JSON.stringify({ valid: true, checked: 14, first_broken_id: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    });

    const admin: User = { id: "admin-1", email: "admin@example.test", role: "SYSTEM_ADMIN" };
    const { container } = renderWithQuery(
      <WorkspaceShell token="tok" user={admin} signOut={vi.fn()}>
        <AdminDashboard token="tok" />
      </WorkspaceShell>,
    );

    await waitFor(() => expect(screen.getByText("candidate@example.test")).toBeTruthy());
    await assertNoAxeViolations(container);

    await user.selectOptions(screen.getByLabelText("Role for candidate@example.test"), "VERIFIER");
    await user.click(screen.getByRole("button", { name: "Save role for candidate@example.test" }));
    await waitFor(() => expect(screen.getByText(/updated user 11111111 to VERIFIER/i)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "Verify audit chain" }));
    await waitFor(() => expect(screen.getByText(/valid \(14\)/i)).toBeTruthy());

    // Emergency key revocation requires explicit confirmation modal
    await user.click(screen.getByRole("button", { name: "Revoke signing key for Acme Robotics" }));
    expect(screen.getByRole("dialog", { name: "Revoke company signing key?" })).toBeTruthy();

    // Cancelling leaves server untouched
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/revoke-key"))).toBe(false);

    // Re-open and confirm
    await user.click(screen.getByRole("button", { name: "Revoke signing key for Acme Robotics" }));
    await user.click(screen.getByRole("button", { name: "Revoke key" }));
    await waitFor(() =>
      expect(screen.getByText(/revoked ed25519 signing key for acme robotics/i)).toBeTruthy(),
    );
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/revoke-key"))).toBe(true);
  });

  it("files fraud reports and enforces appeal validation in ReportFraudPage and FiledReportsPanel", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith("/offers")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "off-1", filename: "offer.pdf", state: "VERIFIED", trust_level: "GREEN" }],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/reports") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "rep-blk-1234",
                category: "payment scam",
                status: "BLACKLISTED",
                created_at: new Date().toISOString(),
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/reports") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "rep-new-9999", status: "REPORTED" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/reports/rep-blk-1234/appeal") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "rep-blk-1234", status: "APPEALED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    });

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const { container } = renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <ReportFraudPage token="tok" />
      </WorkspaceShell>,
    );

    await waitFor(() => expect(screen.getByText("BLACKLISTED")).toBeTruthy());
    await assertNoAxeViolations(container);

    // Short appeal rationale fails client validation
    await user.type(screen.getByLabelText("Appeal rationale for rep-blk-1234"), "Too short");
    await user.click(screen.getByRole("button", { name: /submit appeal for payment scam/i }));
    await waitFor(() => expect(screen.getByText(/appeal rationale must be at least 10 characters/i)).toBeTruthy());

    // Valid appeal succeeds
    await user.type(screen.getByLabelText("Appeal rationale for rep-blk-1234"), " with full supporting proof");
    await user.click(screen.getByRole("button", { name: /submit appeal for payment scam/i }));
    await waitFor(() => expect(screen.getByText(/appeal submitted for report rep-blk-/i)).toBeTruthy());

    // File a new evidence-backed report
    await user.type(screen.getByLabelText(/sender identifier/i), "scam-hr@fake.example");
    await user.type(screen.getByLabelText(/incident summary/i), "Demanded registration fee before onboarding.");
    await user.type(screen.getByLabelText(/supporting evidence/i), "Invoice ref #9921");
    await user.click(screen.getByRole("button", { name: "Submit evidence-backed report" }));
    await waitFor(() => expect(screen.getByText(/report rep-new- logged/i)).toBeTruthy());
  });

  it("renders IssuedOffersPanel actions and OfferDetailPage verification/AI/artifact workflows", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:offer-doc");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      if (url.endsWith("/issuer/company")) {
        return new Response(
          JSON.stringify({
            company: {
              id: "co-1",
              name: "Acme Corp",
              domain: "acme.com",
              domain_verified: true,
              key_revoked: false,
              key_version: 2,
              dns_txt_host: "_offersecure.acme.com",
              dns_txt_record: "offersecure-verify=tok",
              created_at: new Date().toISOString(),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/issuer/offers") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "off-iss-1",
                public_id: "pub-iss-1",
                verify_path: "/verify/pub-iss-1",
                state: "VERIFIED",
                title: "Staff Engineer",
                currency: "USD",
                issued_at: new Date().toISOString(),
                revoked_at: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/issuer/offers/off-iss-1/revoke")) {
        return new Response(JSON.stringify({ id: "off-iss-1", state: "REVOKED" }), { status: 200 });
      }
      if (url.endsWith("/issuer/offers/off-iss-1/pdf") || url.endsWith("/issuer/offers/off-iss-1/qr")) {
        return new Response(new Blob(["mock-artifact"]), { status: 200 });
      }
      if (url.endsWith("/offers/offer-detail-1")) {
        return new Response(
          JSON.stringify({
            id: "offer-detail-1",
            filename: "detailed.pdf",
            public_id: "off-iss-1",
            state: "VERIFIED",
            trust_level: "GREEN",
            risk_score: 0,
            created_at: new Date().toISOString(),
            parsed: {
              employer: "Acme Corp",
              candidate_name: "Alice",
              designation: "Staff Engineer",
              base_minor: 18_000_000,
              bonus_minor: 2_000_000,
              joining_bonus_minor: 500_000,
              equity: "1000 RSUs",
              currency: "USD",
              extraction_method: "pdf-flate-operators",
              ocr_status: "SKIPPED",
              missing_fields: ["joining_date"],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/offers/offer-detail-1/signals")) {
        return new Response(
          JSON.stringify({
            signals: [{ name: "issuer_signature", level: "POSITIVE", evidence: "Valid Ed25519 signature" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/offers/offer-detail-1/verify")) {
        return new Response(JSON.stringify({ trust_level: "GREEN", risk_score: 0, reasons: [] }), { status: 200 });
      }
      if (url.endsWith("/offers/offer-detail-1/ai-explanation")) {
        return new Response(
          JSON.stringify({
            summary: "Verified Acme Corp signature with zero risk flags.",
            disclaimer: "Advisory explanation only.",
            provider: "deterministic-fallback",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    });

    const hr: User = { id: "u2", email: "hr@acme.test", role: "HR_ADMIN" };
    const issuerView = renderWithQuery(
      <WorkspaceShell token="tok" user={hr} signOut={vi.fn()}>
        <IssuerDashboard token="tok" />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByText("Staff Engineer")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Download PDF for Staff Engineer" }));
    await user.click(screen.getByRole("button", { name: "Download QR SVG for Staff Engineer" }));
    await user.click(screen.getByRole("button", { name: "Revoke offer Staff Engineer" }));
    await waitFor(() => expect(screen.getByText(/issued offer off-iss- revoked/i)).toBeTruthy());
    issuerView.unmount();

    const candidate: User = { id: "u1", email: "alice@example.test", role: "CANDIDATE" };
    const detailView = renderWithQuery(
      <WorkspaceShell token="tok" user={candidate} signOut={vi.fn()}>
        <Routes>
          <Route path="/offers/:offerId" element={<OfferDetailPage token="tok" />} />
        </Routes>
      </WorkspaceShell>,
      "/offers/offer-detail-1",
    );
    await waitFor(() => expect(screen.getByText("1000 RSUs")).toBeTruthy());
    expect(screen.getByText(/missing or ambiguous fields: joining_date/i)).toBeTruthy();
    await assertNoAxeViolations(detailView.container);

    await user.click(screen.getByRole("button", { name: "Re-run verification" }));
    await waitFor(() => expect(screen.getByText(/assessment complete: green/i)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "AI plain-language explanation" }));
    await waitFor(() => expect(screen.getByText(/verified acme corp signature/i)).toBeTruthy());
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/offers/offer-detail-1/ai-explanation"))).toBe(true);
    detailView.unmount();
  });

  it("drives RootApp sign-in, role-guarded routing, AuthPage registration, aria-invalid errors, and sign-out", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    let currentUser: User = { id: "u-cand", email: "newcand@example.test", role: "CANDIDATE" };
    let failLogin = true;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith("/auth/register")) {
        return new Response(JSON.stringify({ id: currentUser.id, role: currentUser.role }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/auth/login")) {
        if (failLogin) {
          return new Response(JSON.stringify({ detail: "Invalid credentials" }), {
            status: 401,
            headers: { "Content-Type": "application/problem+json" },
          });
        }
        return new Response(JSON.stringify({ access_token: "fresh-tok", token_type: "bearer" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/auth/logout")) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/me")) {
        return new Response(JSON.stringify(currentUser), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/directory/summary")) {
        return new Response(JSON.stringify({ verified_companies: [], blacklist_advisories: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const appView = renderWithQuery(<RootApp />, "/login");
    await waitFor(() => expect(screen.getByRole("heading", { name: /welcome back/i })).toBeTruthy());

    // Keyboard End/Home switch tabs cleanly
    const signInTab = screen.getByRole("tab", { name: "Sign in" });
    signInTab.focus();
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Create account" }).getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Home}");
    expect(signInTab.getAttribute("aria-selected")).toBe("true");

    // Failed login binds aria-invalid and aria-describedby on inputs
    await user.type(screen.getByLabelText("Email address"), "newcand@example.test");
    await user.type(screen.getByLabelText("Password"), "StrongPassphrase2026!");
    await user.click(screen.getByRole("button", { name: /sign in to workspace/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/invalid credentials/i));
    expect(screen.getByLabelText("Email address").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Password").getAttribute("aria-invalid")).toBe("true");

    // Switch to Create account and complete registration -> transitions into AuthenticatedApp
    failLogin = false;
    await user.click(screen.getByRole("tab", { name: "Create account" }));
    await user.click(screen.getByRole("button", { name: /create secure workspace/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy());

    // Sign out returns to LandingPage
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /verify offer authenticity/i })).toBeTruthy());
    appView.unmount();

    // Role-guarded routes redirect VERIFIER on /offers to /workspace
    currentUser = { id: "u-ver", email: "verifier@example.test", role: "VERIFIER" };
    window.localStorage.setItem("offersecure_session_hint", "1");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.endsWith("/auth/session")) {
        return new Response(
          JSON.stringify({ authenticated: true, access_token: "ver-tok", user: currentUser }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/directory/summary")) {
        return new Response(JSON.stringify({ verified_companies: [], blacklist_advisories: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const verView = renderWithQuery(<RootApp />, "/offers");
    await waitFor(() => expect(screen.getByRole("heading", { name: /restricted sender lookup/i })).toBeTruthy());
    expect(fetchSpy).toHaveBeenCalled();
    verView.unmount();
  });

  it("handles ModeratorDashboard queue selection, audit check, and transition + IssuerDashboard onboarding, key lifecycle, and offer issuance", async () => {
    const user = userEvent.setup();
    let companyState: {
      id: string;
      name: string;
      domain: string;
      domain_verified: boolean;
      key_version: number;
      key_revoked: boolean;
      dns_txt_host: string;
      dns_txt_record: string;
      created_at: string;
    } | null = null;
    let modStatus: "REPORTED" | "UNDER_REVIEW" = "REPORTED";

    const jsonRes = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });

    const handleIssuerFetch = (url: string, method: string): Response | null => {
      if (url.endsWith("/issuer/company") && method === "GET") return jsonRes({ company: companyState });
      if (url.endsWith("/issuer/company") && method === "POST") {
        companyState = {
          id: "co-new-1",
          name: "Nimbus Labs",
          domain: "nimbus.example",
          domain_verified: false,
          key_version: 1,
          key_revoked: false,
          dns_txt_host: "_offersecure.nimbus.example",
          dns_txt_record: "offersecure-verify=tok123",
          created_at: new Date().toISOString(),
        };
        return jsonRes(companyState, 201);
      }
      if (url.endsWith("/issuer/company/verify-domain")) {
        if (companyState) companyState.domain_verified = true;
        return jsonRes({
          verified: true,
          mode: "simulated_demo",
          note: "Demo domain verified.",
          dns_txt_host: "_offersecure.nimbus.example",
          dns_txt_record: "offersecure-verify=tok123",
        });
      }
      if (url.endsWith("/issuer/company/rotate-key")) {
        if (companyState) companyState.key_version = 2;
        return jsonRes({ id: "co-new-1", key_version: 2, revoke_previous: false, status: "key_rotated" });
      }
      if (url.endsWith("/issuer/company/revoke-key")) {
        if (companyState) companyState.key_revoked = true;
        return jsonRes({ id: "co-new-1", status: "key_revoked" });
      }
      if (url.endsWith("/issuer/offers") && method === "POST") {
        return jsonRes({ id: "off-signed-9", verify_path: "/verify/pub-signed-9", note: "Signed" }, 201);
      }
      return null;
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = requestUrl(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/moderation/reports")) {
        return jsonRes({
          items: [
            {
              id: "rep-mod-1",
              category: "Advance-fee demand",
              status: modStatus,
              evidence_hash: "abcdef1234567890",
              evidence_verified: modStatus !== "REPORTED",
              created_at: new Date().toISOString(),
            },
          ],
          total: 1,
        });
      }
      if (url.endsWith("/moderation/reports/rep-mod-1") && method === "GET") {
        return jsonRes({
          id: "rep-mod-1",
          status: modStatus,
          category: "Advance-fee demand",
          narrative: "Requested INR 5000 upfront deposit.",
          evidence: "Payment screenshot hash abcdef",
          evidence_hash: "abcdef1234567890",
          evidence_verified: modStatus !== "REPORTED",
        });
      }
      if (url.endsWith("/moderation/reports/rep-mod-1/transition")) {
        modStatus = "UNDER_REVIEW";
        return jsonRes({ id: "rep-mod-1", status: "UNDER_REVIEW" });
      }
      if (url.endsWith("/audit/verify")) {
        return jsonRes({ valid: true, checked: 14, first_broken_id: null });
      }
      return handleIssuerFetch(url, method) ?? jsonRes({ items: [], total: 0 });
    });

    const sysAdmin: User = { id: "u-admin", email: "admin@example.test", role: "SYSTEM_ADMIN" };
    const modView = renderWithQuery(
      <WorkspaceShell token="tok" user={sysAdmin} signOut={vi.fn()}>
        <ModeratorDashboard token="tok" user={sysAdmin} />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByText("Advance-fee demand")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Verify audit chain" }));
    await waitFor(() => expect(screen.getByText(/verified 14 audit entries/i)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /advance-fee demand/i }));
    await waitFor(() => expect(screen.getByText(/requested inr 5000 upfront deposit/i)).toBeTruthy());
    await assertNoAxeViolations(modView.container);

    await user.click(screen.getByLabelText(/mark submitted evidence as verified/i));
    await user.type(screen.getByLabelText(/moderator rationale/i), "Corroborated fee screenshot against payment trace.");
    await user.click(screen.getByRole("button", { name: "Record moderation decision" }));
    await waitFor(() => expect(screen.getByText(/moved to under_review/i)).toBeTruthy());
    modView.unmount();

    const hr: User = { id: "u-hr", email: "hr@nimbus.example", role: "HR_ADMIN" };
    const issuerView = renderWithQuery(
      <WorkspaceShell token="tok" user={hr} signOut={vi.fn()}>
        <IssuerDashboard token="tok" />
      </WorkspaceShell>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /onboard company & generate key/i })).toBeTruthy());
    await user.type(screen.getByLabelText("Legal company name"), "Nimbus Labs");
    await user.type(screen.getByLabelText("Corporate domain"), "nimbus.example");
    await user.click(screen.getByRole("button", { name: /onboard company & generate key/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /simulate verification/i })).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /simulate verification/i }));
    await waitFor(() => expect(screen.getByText("Demo domain verified.")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /^rotate signing key$/i }));
    await waitFor(() => expect(screen.getByText(/rotated company ed25519 signing key to version v2/i)).toBeTruthy());

    await user.type(screen.getByLabelText(/candidate user id/i), "11111111-1111-4111-8111-111111111111");
    await user.type(screen.getByLabelText(/role title/i), "Principal Engineer");
    await user.type(screen.getByLabelText(/annual base/i), "32000000");
    await user.click(screen.getByRole("button", { name: /sign & issue offer/i }));
    await waitFor(() => expect(screen.getByText(/signed offer issued/i)).toBeTruthy());
    await assertNoAxeViolations(issuerView.container);

    await user.click(screen.getByRole("button", { name: /revoke signing key/i }));
    const confirmDialog = await screen.findByRole("dialog");
    expect(confirmDialog).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /revoke permanently/i }));
    await waitFor(() => expect(screen.getByText(/signing key revoked permanently/i)).toBeTruthy());
    issuerView.unmount();
  });

  it("verifies skip-link outside main on PublicVerifyPage/PublicSharePage, image fallbacks, and lookup navigation on LandingPage", async () => {
    const user = userEvent.setup();
    const landingView = renderWithQuery(
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/verify/:publicId" element={<div data-testid="verified-route">Navigated</div>} />
      </Routes>,
      "/",
    );
    const images = landingView.container.querySelectorAll("img");
    for (const img of images) {
      fireEvent.error(img);
    }
    await waitFor(() => expect(landingView.container.querySelectorAll('.media-fallback[role="img"]')).toHaveLength(2));
    await assertNoAxeViolations(landingView.container);

    await user.type(landingView.container.querySelector("#landing-public-id") as HTMLInputElement, "off_test_99");
    await user.click(screen.getByRole("button", { name: "Verify status" }));
    await waitFor(() => expect(screen.getByTestId("verified-route")).toBeTruthy());
    landingView.unmount();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.includes("/verify/revoked-id")) {
        return new Response(
          JSON.stringify({ status: "REVOKED", company: "Acme Corp", issue_date: "2026-11-01", identity: "Hidden" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/shares/bad-share")) {
        return new Response(JSON.stringify({ detail: "Share expired" }), {
          status: 410,
          headers: { "Content-Type": "application/problem+json" },
        });
      }
      return new Response("{}", { status: 404 });
    });

    const verifyView = renderWithQuery(
      <Routes>
        <Route path="/verify/:publicId" element={<PublicVerifyPage />} />
      </Routes>,
      "/verify/revoked-id",
    );
    await waitFor(() => expect(screen.getByText("REVOKED")).toBeTruthy());
    const verifySkip = verifyView.container.querySelector("a.skip") as HTMLElement;
    const verifyMain = verifyView.container.querySelector("main#main-content") as HTMLElement;
    expect(verifySkip).toBeTruthy();
    expect(verifyMain.contains(verifySkip)).toBe(false);
    await assertNoAxeViolations(verifyView.container);
    verifyView.unmount();

    const shareErrView = renderWithQuery(
      <Routes>
        <Route path="/share/:token" element={<PublicSharePage />} />
      </Routes>,
      "/share/bad-share",
    );
    await waitFor(() => expect(shareErrView.getByRole("alert").textContent).toMatch(/share expired/i));
    const shareSkip = shareErrView.container.querySelector("a.skip") as HTMLElement;
    const shareMain = shareErrView.container.querySelector("main#main-content") as HTMLElement;
    expect(shareSkip).toBeTruthy();
    expect(shareMain.contains(shareSkip)).toBe(false);
    await assertNoAxeViolations(shareErrView.container);
    shareErrView.unmount();
  });
});
