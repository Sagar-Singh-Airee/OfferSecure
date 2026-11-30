// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Alert,
  ConfirmModal,
  EmptyState,
  KeyValueList,
  LoadingSkeleton,
  PaginationBar,
  RiskMeter,
  StatGrid,
  StatusBadge,
  TrustBadge,
} from "./Ui";

describe("Ui components", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders TrustBadge and StatusBadge with accessible labels", () => {
    expect(renderToStaticMarkup(<TrustBadge value={null} />)).toContain("Pending review");
    expect(renderToStaticMarkup(<TrustBadge value="GREEN" />)).toContain("badge--green");
    expect(renderToStaticMarkup(<TrustBadge value="GREEN" />)).toContain("Verified");
    expect(renderToStaticMarkup(<TrustBadge value="YELLOW" />)).toContain("Needs review");
    expect(renderToStaticMarkup(<TrustBadge value="RED" />)).toContain("High risk");
    expect(renderToStaticMarkup(<StatusBadge tone="red" icon="×" label="Revoked" />)).toContain("badge--red");
  });

  it("clamps RiskMeter score and sets ARIA progressbar attributes", () => {
    const html = renderToStaticMarkup(<RiskMeter score={135} trust="RED" />);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('aria-label="Risk score 100 out of 100"');
    expect(html).toContain("meter__fill--red");
    expect(html).toContain("width:100%");
  });

  it("uses role=alert for error Alert and role=status for info/ok", () => {
    const errHtml = renderToStaticMarkup(<Alert message="Failed" variant="error" />);
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain("Action needed:");

    const okHtml = renderToStaticMarkup(<Alert message="Saved" variant="ok" />);
    expect(okHtml).toContain('role="status"');
    expect(okHtml).toContain("Confirmed:");
  });

  it("renders LoadingSkeleton, KeyValueList, StatGrid, and EmptyState", () => {
    const skelHtml = renderToStaticMarkup(<LoadingSkeleton count={4} label="Loading offers" />);
    expect(skelHtml).toContain('role="status"');
    expect(skelHtml).toContain('aria-label="Loading offers"');
    expect(skelHtml.match(/skeleton-card/g)?.length).toBe(4);

    const kvHtml = renderToStaticMarkup(
      <KeyValueList items={[{ label: "Domain", value: "acme.com", mono: true }]} />,
    );
    expect(kvHtml).toContain("Domain");
    expect(kvHtml).toContain("acme.com");
    expect(kvHtml).toContain('class="mono"');

    const statHtml = renderToStaticMarkup(
      <StatGrid items={[{ label: "Total", value: 12 }]} />,
    );
    expect(statHtml).toContain("stat-card");
    expect(statHtml).toContain("12");

    const emptyHtml = renderToStaticMarkup(<EmptyState message="Nothing found" />);
    expect(emptyHtml).toContain("Nothing found");
  });

  it("renders PaginationBar and navigates pages cleanly", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(
      <PaginationBar
        page={1}
        totalPages={3}
        totalItems={25}
        pageSize={10}
        onPageChange={onPageChange}
        ariaLabel="Test pagination"
      />,
    );
    expect(screen.getByText("Showing 11–20 of 25")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(onPageChange).toHaveBeenCalledWith(0);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it("renders ConfirmModal and supports confirm, cancel, Escape dismissal, Tab focus trapping, and focus restoration", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    function ModalHarness({ open }: { open: boolean }): JSX.Element {
      return (
        <div>
          <button type="button">Opener trigger</button>
          <ConfirmModal
            open={open}
            title="Revoke signing key?"
            description="This permanently disables signing for new offers."
            confirmLabel="Yes, revoke"
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
        </div>
      );
    }

    const { rerender } = render(<ModalHarness open={false} />);
    const opener = screen.getByRole("button", { name: "Opener trigger" });
    opener.focus();
    expect(document.activeElement).toBe(opener);

    rerender(<ModalHarness open={true} />);
    expect(screen.getByRole("dialog")).toBeTruthy();

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    const confirmBtn = screen.getByRole("button", { name: "Yes, revoke" });
    expect(document.activeElement).toBe(cancelBtn);

    await user.tab();
    expect(document.activeElement).toBe(confirmBtn);
    await user.tab();
    expect(document.activeElement).toBe(cancelBtn);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(confirmBtn);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rerender(<ModalHarness open={false} />);
    expect(document.activeElement).toBe(opener);
  });

  it("keeps keyboard focus trapped inside ConfirmModal when all buttons are disabled during busy state", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    function BusyHarness({ open, busy }: { open: boolean; busy: boolean }): JSX.Element {
      return (
        <div>
          <button type="button">Opener trigger</button>
          <button type="button">Behind modal target</button>
          <ConfirmModal
            open={open}
            busy={busy}
            title="Revoke signing key?"
            description="Operation in progress."
            confirmLabel="Yes, revoke"
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
        </div>
      );
    }

    const { rerender } = render(<BusyHarness open={false} busy={false} />);
    const opener = screen.getByRole("button", { name: "Opener trigger" });
    opener.focus();

    rerender(<BusyHarness open={true} busy={false} />);
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancelBtn);

    rerender(<BusyHarness open={true} busy={true} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(dialog);

    await user.tab();
    expect(document.activeElement).toBe(dialog);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(dialog);
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();

    rerender(<BusyHarness open={false} busy={false} />);
    expect(document.activeElement).toBe(opener);
  });
});
