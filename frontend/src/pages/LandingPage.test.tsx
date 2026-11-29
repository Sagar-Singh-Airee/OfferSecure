import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { describe, expect, it } from "vitest";
import { LandingPage } from "./LandingPage";

describe("LandingPage accessibility and layout structure", () => {
  it("renders skip link, 3-zone header, accessible images, and public lookup form", () => {
    const html = renderToStaticMarkup(
      <StaticRouter location="/">
        <LandingPage />
      </StaticRouter>,
    );
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('aria-label="Public navigation"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain("hero_trust_vault_1795961118410.jpg");
    expect(html).toContain("showcase_pay_passport_1795961119169.jpg");
    expect(html).toContain("Verify offer authenticity");
    expect(html).toContain('id="landing-public-id"');
  });
});
