import { describe, expect, it } from "@jest/globals";
import { getHighContrastTextColor } from "./themeOnSurface";

describe("getHighContrastTextColor", () => {
  it.each([
    [["#4FB0B0", "#72B9B5"], "#000000"],
    [["#F59E0B", "#D2675C"], "#000000"],
    [["#172554", "#0f172a"], "#ffffff"],
  ])("selects the stronger text contrast for %s", (backgrounds, expected) => {
    expect(getHighContrastTextColor(backgrounds)).toBe(expected);
  });
});
