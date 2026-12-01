/**
 * Safe light power command flow (pure, unit-testable).
 *
 * Nothing is painted as ON/OFF before the processor confirms: the UI shows
 * "Pending" while the command is in flight. On success the confirmed state is
 * re-read from the processor (`settle`). On failure or timeout the last confirmed
 * state is re-read (`refresh`) so the display never keeps an unconfirmed value.
 * A shared in-flight flag blocks duplicate commands from rapid clicks.
 */

export const POWER_COMMAND_TIMEOUT_MS = 20_000

export type PowerCommandResult =
  | { status: "confirmed" }
  | { status: "failed"; message: string }
  | { status: "ignored" }

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export async function runPowerCommand(options: {
  inFlight: { current: boolean }
  send: () => Promise<unknown>
  /** Wait for the fade and read the confirmed state back from the processor. */
  settle: () => Promise<void>
  /** Re-read the last confirmed state after a failed/timed-out command. */
  refresh: () => Promise<void>
  timeoutMs?: number
  refreshTimeoutMs?: number
}): Promise<PowerCommandResult> {
  const { inFlight } = options
  if (inFlight.current) return { status: "ignored" }
  inFlight.current = true
  try {
    await withTimeout(
      options.send(),
      options.timeoutMs ?? POWER_COMMAND_TIMEOUT_MS,
      "The processor did not confirm the command in time",
    )
    await options.settle()
    return { status: "confirmed" }
  } catch (error) {
    try {
      await withTimeout(
        options.refresh(),
        options.refreshTimeoutMs ?? 10_000,
        "Refreshing the confirmed light status timed out",
      )
    } catch {
      // Keep the original command error; the display is only updated by confirmed reads.
    }
    return {
      status: "failed",
      message: error instanceof Error ? error.message : "Failed to update area power",
    }
  } finally {
    inFlight.current = false
  }
}
