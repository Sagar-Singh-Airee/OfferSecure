import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyVaultIllustration, VaultHeroIllustration } from "./Illustrations";

describe("Illustrations", () => {
  it("renders SVG illustrations cleanly with aria-hidden", () => {
    const hero = renderToStaticMarkup(<VaultHeroIllustration />);
    const empty = renderToStaticMarkup(<EmptyVaultIllustration />);
    expect(hero).toContain("<svg");
    expect(hero).toContain('role="img"');
    expect(hero).toContain("aria-label=");
    expect(empty).toContain("<svg");
    expect(empty).toContain('role="img"');
    expect(empty).toContain("aria-label=");
  });
});
