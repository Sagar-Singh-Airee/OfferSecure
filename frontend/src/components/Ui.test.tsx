import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Alert, LoadingSkeleton, RiskMeter, TrustBadge } from "./Ui";

describe("Ui components", () => {
  it("renders TrustBadge with accessible status label for each trust level", () => {
    expect(renderToStaticMarkup(<TrustBadge value={null} />)).toContain("Pending review");
    expect(renderToStaticMarkup(<TrustBadge value="GREEN" />)).toContain("badge--green");
    expect(renderToStaticMarkup(<TrustBadge value="GREEN" />)).toContain("Verified");
    expect(renderToStaticMarkup(<TrustBadge value="YELLOW" />)).toContain("Needs review");
    expect(renderToStaticMarkup(<TrustBadge value="RED" />)).toContain("High risk");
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

  it("renders LoadingSkeleton with status role and requested card count", () => {
    const html = renderToStaticMarkup(<LoadingSkeleton count={4} label="Loading offers" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading offers"');
    expect(html.match(/skeleton-card/g)?.length).toBe(4);
  });
});
