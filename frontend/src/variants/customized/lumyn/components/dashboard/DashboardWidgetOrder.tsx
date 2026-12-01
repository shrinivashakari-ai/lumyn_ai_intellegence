import { useState } from "react"

export type DashboardWidgetKey = string

interface DashboardWidgetOrderState {
  order: DashboardWidgetKey[]
  isRearranging: boolean
  setIsRearranging: (enabled: boolean) => void
  moveWidget: (widgetKey: DashboardWidgetKey, direction: -1 | 1) => void
  resetOrder: () => void
}

function readOrder(storageKey: string, defaultOrder: DashboardWidgetKey[]): DashboardWidgetKey[] {
  const saved = window.localStorage.getItem(storageKey)
  if (!saved) return defaultOrder

  try {
    const parsed: unknown = JSON.parse(saved)
    if (!Array.isArray(parsed) || parsed.some((key) => typeof key !== "string")) {
      throw new Error(`Saved widget order "${storageKey}" is not a string array.`)
    }
    const savedKeys = parsed as string[]
    return [
      ...savedKeys.filter((key) => defaultOrder.includes(key)),
      ...defaultOrder.filter((key) => !savedKeys.includes(key)),
    ]
  } catch (error) {
    window.localStorage.removeItem(storageKey)
    if (error instanceof SyntaxError) return defaultOrder
    throw error
  }
}

export function useDashboardWidgetOrder(
  storageKey: string,
  defaultOrder: DashboardWidgetKey[],
): DashboardWidgetOrderState {
  const [order, setOrder] = useState(() => readOrder(storageKey, defaultOrder))
  const [isRearranging, setIsRearranging] = useState(false)

  function moveWidget(widgetKey: DashboardWidgetKey, direction: -1 | 1) {
    const currentIndex = order.indexOf(widgetKey)
    const nextIndex = currentIndex + direction
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= order.length) return

    const nextOrder = [...order]
    ;[nextOrder[currentIndex], nextOrder[nextIndex]] = [
      nextOrder[nextIndex],
      nextOrder[currentIndex],
    ]
    window.localStorage.setItem(storageKey, JSON.stringify(nextOrder))
    setOrder(nextOrder)
  }

  function resetOrder() {
    const defaultOrderCopy = [...defaultOrder]
    window.localStorage.setItem(storageKey, JSON.stringify(defaultOrderCopy))
    setOrder(defaultOrderCopy)
  }

  return { order, isRearranging, setIsRearranging, moveWidget, resetOrder }
}
