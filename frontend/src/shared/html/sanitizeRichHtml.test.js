import { sanitizeRichHtml } from "./sanitizeRichHtml";

describe("sanitizeRichHtml local-only links", () => {
  it("removes external and protocol-relative link targets", () => {
    const result = sanitizeRichHtml(
      '<a href="https://example.com">external</a> <a href="//example.com">protocol-relative</a>',
    );
    const document = new DOMParser().parseFromString(result, "text/html");

    expect(document.querySelector("a[href]")).toBeNull();
    expect(document.body.textContent).toContain("external");
    expect(document.body.textContent).toContain("protocol-relative");
  });

  it("keeps local root-relative links", () => {
    const result = sanitizeRichHtml('<a href="/help_files/guide.pdf">guide</a>');

    expect(result).toContain('href="/help_files/guide.pdf"');
  });
});
