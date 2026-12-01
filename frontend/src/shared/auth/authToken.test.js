import { getToken, getValidToken, validateToken } from "./authToken";

describe("auth token compatibility", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("reads the customized access_token when lutron is absent", () => {
    localStorage.setItem("access_token", "customized.session-hint");

    expect(getToken()).toBe("customized.session-hint");
  });

  test("accepts a local session hint without treating it as a JWT", () => {
    localStorage.setItem("lutron", "customized.session-hint");

    expect(validateToken("customized.session-hint")).toBe(true);
    expect(getValidToken()).toBe("customized.session-hint");
  });

  test("prefers the legacy lutron token", () => {
    localStorage.setItem("lutron", "legacy.session-hint");
    localStorage.setItem("access_token", "customized.session-hint");

    expect(getToken()).toBe("legacy.session-hint");
  });
});
