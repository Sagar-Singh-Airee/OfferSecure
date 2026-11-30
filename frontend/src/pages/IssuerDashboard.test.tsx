// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { issuerApi, type CompanyProfile, type RotateKeyResponse, type VerifyDomainResponse } from "../api";
import { IssuerDashboard } from "./IssuerDashboard";

function renderIssuerDashboard() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <IssuerDashboard token="test-token" />
    </QueryClientProvider>,
  );
}

describe("IssuerDashboard async race safety", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ignores stale successful responses resolving out of order and skips state updates after unmount", async () => {
    const company: CompanyProfile = {
      id: "co-1",
      name: "Acme Corp",
      domain: "acme.com",
      domain_verified: false,
      key_version: 1,
      key_revoked: false,
      dns_txt_host: "_offersecure.acme.com",
      dns_txt_record: "offersecure-verify=tok",
      created_at: new Date().toISOString(),
    };

    vi.spyOn(issuerApi, "getCompany").mockResolvedValue({ company });
    vi.spyOn(issuerApi, "listIssuedOffers").mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    let resolveFirst: ((value: VerifyDomainResponse) => void) | undefined;
    const firstPromise = new Promise<VerifyDomainResponse>((resolve) => {
      resolveFirst = resolve;
    });
    let resolveSecond: ((value: VerifyDomainResponse) => void) | undefined;
    const secondPromise = new Promise<VerifyDomainResponse>((resolve) => {
      resolveSecond = resolve;
    });

    const verifySpy = vi
      .spyOn(issuerApi, "verifyDomain")
      .mockImplementationOnce(() => firstPromise)
      .mockImplementationOnce(() => secondPromise);

    const view = renderIssuerDashboard();

    const dnsButton = await screen.findByRole("button", { name: /check live dns txt/i });
    const demoButton = screen.getByRole("button", { name: /simulate verification/i });

    act(() => {
      fireEvent.click(dnsButton);
    });
    act(() => {
      fireEvent.click(demoButton);
    });
    expect(verifySpy).toHaveBeenCalledTimes(2);

    // Second request finishes first and updates notice
    await act(async () => {
      resolveSecond?.({
        verified: true,
        mode: "demo",
        note: "Fresh demo verification succeeded",
        dns_txt_host: "_offersecure.acme.com",
        dns_txt_record: "offersecure-verify=tok",
      });
      await Promise.resolve();
    });
    expect(await screen.findByText("Fresh demo verification succeeded")).toBeTruthy();

    // First stale request resolves later with success: must NOT overwrite newer notice
    await act(async () => {
      resolveFirst?.({
        verified: false,
        mode: "dns",
        note: "Stale DNS response",
        dns_txt_host: "_offersecure.acme.com",
        dns_txt_record: "offersecure-verify=tok",
      });
      await Promise.resolve();
    });
    expect(screen.queryByText("Stale DNS response")).toBeNull();
    expect(screen.getByText("Fresh demo verification succeeded")).toBeTruthy();

    // Now test unmount while rotateKey is still pending
    let resolveRotate: ((value: RotateKeyResponse) => void) | undefined;
    const rotatePromise = new Promise<RotateKeyResponse>((resolve) => {
      resolveRotate = resolve;
    });
    let rotateSignal: AbortSignal | undefined;
    vi.spyOn(issuerApi, "rotateKey").mockImplementation((_t, _r, signal) => {
      rotateSignal = signal;
      return rotatePromise;
    });

    const rotateBtn = screen.getByRole("button", { name: /rotate signing key/i });
    act(() => {
      fireEvent.click(rotateBtn);
    });
    expect(rotateSignal?.aborted).toBe(false);

    view.unmount();
    expect(rotateSignal?.aborted).toBe(true);

    await act(async () => {
      resolveRotate?.({
        id: "co-1",
        key_version: 2,
        revoke_previous: false,
        status: "rotated",
      });
      await Promise.resolve();
    });
  });
});
