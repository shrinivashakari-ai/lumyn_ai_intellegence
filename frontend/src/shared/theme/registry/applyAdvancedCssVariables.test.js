import { afterEach, describe, expect, it } from "@jest/globals";
import { applyAdvancedCssVariables } from "./applyAdvancedCssVariables";
import { resolveApplicationPageTextOn } from "../../../variants/advanced/utils/themePageBackground";

const root = document.documentElement;
let originalStyle;
let originalClassName;

describe("applyAdvancedCssVariables", () => {
  afterEach(() => {
    if (originalStyle === null) {
      root.removeAttribute("style");
    } else {
      root.setAttribute("style", originalStyle);
    }
    root.className = originalClassName;
  });

  it.each([
    ["light", "#f5f5f5"],
    ["dark", "#121820"],
  ])("maps the active %s background to adaptive page text tokens", (_mode, background) => {
    originalStyle = root.getAttribute("style");
    originalClassName = root.className;

    applyAdvancedCssVariables(
      { background, content: background, button: "#1565c0" },
      "/assets/defaultBg.png"
    );

    const expected = resolveApplicationPageTextOn(background);
    expect(root.style.getPropertyValue("--app-page-text")).toBe(expected.primary);
    expect(root.style.getPropertyValue("--app-page-muted-text")).toBe(expected.secondary);
  });
});
