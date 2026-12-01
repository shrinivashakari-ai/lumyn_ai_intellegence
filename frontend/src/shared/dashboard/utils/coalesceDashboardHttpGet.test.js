import { coalesceDashboardHttpGet } from "./coalesceDashboardHttpGet";

describe("coalesceDashboardHttpGet local-only URLs", () => {
  it("normalizes localhost URLs to loopback IPs", async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: "ok" }) };

    await coalesceDashboardHttpGet(client, "http://localhost:8000/dashboard/energy");

    expect(client.get).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/dashboard/energy",
      expect.any(Object),
    );
  });

  it.each([
    "https://example.com/data",
    "http://192.168.1.10:8000/data",
    "//example.com/data",
    "javascript:alert(1)",
  ])("rejects non-local request URL %s before invoking the client", (url) => {
    const client = { get: jest.fn() };

    expect(() => coalesceDashboardHttpGet(client, url)).toThrow();
    expect(client.get).not.toHaveBeenCalled();
  });
});
