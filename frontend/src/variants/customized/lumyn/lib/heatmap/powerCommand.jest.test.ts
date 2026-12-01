import { runPowerCommand, withTimeout } from "./powerCommand"

const flag = () => ({ current: false })

describe("runPowerCommand", () => {
  it("confirms only after send and settle succeed", async () => {
    const order: string[] = []
    const result = await runPowerCommand({
      inFlight: flag(),
      send: async () => void order.push("send"),
      settle: async () => void order.push("settle"),
      refresh: async () => void order.push("refresh"),
    })
    expect(result).toEqual({ status: "confirmed" })
    expect(order).toEqual(["send", "settle"])
  })

  it("refreshes confirmed state and reports failure when the command fails", async () => {
    const refresh = jest.fn().mockResolvedValue(undefined)
    const settle = jest.fn()
    const result = await runPowerCommand({
      inFlight: flag(),
      send: () => Promise.reject(new Error("processor rejected")),
      settle,
      refresh,
    })
    expect(result).toEqual({ status: "failed", message: "processor rejected" })
    expect(settle).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("times out, refreshes and reports failure", async () => {
    jest.useFakeTimers()
    const refresh = jest.fn().mockResolvedValue(undefined)
    const pending = runPowerCommand({
      inFlight: flag(),
      send: () => new Promise(() => {}),
      settle: jest.fn(),
      refresh,
      timeoutMs: 50,
    })
    await jest.advanceTimersByTimeAsync(60)
    const result = await pending
    expect(result.status).toBe("failed")
    expect(refresh).toHaveBeenCalledTimes(1)
    jest.useRealTimers()
  })

  it("ignores duplicate clicks while a command is in flight, then allows the next", async () => {
    const inFlight = flag()
    let release: () => void = () => {}
    const send = jest.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const first = runPowerCommand({
      inFlight,
      send,
      settle: async () => {},
      refresh: async () => {},
    })
    const duplicate = await runPowerCommand({
      inFlight,
      send,
      settle: async () => {},
      refresh: async () => {},
    })
    expect(duplicate).toEqual({ status: "ignored" })
    expect(send).toHaveBeenCalledTimes(1)
    release()
    expect(await first).toEqual({ status: "confirmed" })
    expect(inFlight.current).toBe(false)
  })

  it("swallows a failing refresh and keeps the command error", async () => {
    const result = await runPowerCommand({
      inFlight: flag(),
      send: () => Promise.reject(new Error("boom")),
      settle: async () => {},
      refresh: () => Promise.reject(new Error("refresh failed")),
    })
    expect(result).toEqual({ status: "failed", message: "boom" })
  })

  it("releases the command lock when refreshing confirmed state hangs", async () => {
    jest.useFakeTimers()
    const inFlight = flag()
    const pending = runPowerCommand({
      inFlight,
      send: () => Promise.reject(new Error("command failed")),
      settle: async () => {},
      refresh: () => new Promise(() => {}),
      refreshTimeoutMs: 50,
    })
    await jest.advanceTimersByTimeAsync(60)
    expect(await pending).toEqual({ status: "failed", message: "command failed" })
    expect(inFlight.current).toBe(false)
    jest.useRealTimers()
  })
})

describe("withTimeout", () => {
  it("resolves when the promise settles in time", async () => {
    await expect(withTimeout(Promise.resolve(7), 1000, "late")).resolves.toBe(7)
  })
})
