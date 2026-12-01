import type { FloorPlanArea } from "../types/floorPlan"

const mockAuthGet = jest.fn()
const mockAuthPost = jest.fn()

jest.doMock("./client", () => ({
  authGet: mockAuthGet,
  authPost: mockAuthPost,
}))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchAreaPanelData } = require("./areaControl")

const fallbackArea: FloorPlanArea = {
  id: 21,
  name: "Conference",
  code: "C1",
  coordinates: [],
  lightStatus: "on",
  lightLevel: 100,
  occupancyStatus: "Occupied",
  loadPercentage: 80,
}

describe("fetchAreaPanelData live retry behavior", () => {
  beforeEach(() => {
    mockAuthGet.mockReset()
    mockAuthPost.mockReset()
    mockAuthPost.mockResolvedValue({ status: "success", area_scenes: [], zones: [] })
  })

  it("retries the live area endpoint after failure and never presents floor-map readings as current area status", async () => {
    mockAuthGet.mockImplementation((path: string) => {
      if (path === "/area/full_area_status") {
        const requestNumber = mockAuthGet.mock.calls.filter(
          ([calledPath]) => calledPath === "/area/full_area_status",
        ).length
        if (requestNumber === 1) return Promise.reject(new Error("temporarily unavailable"))
        return Promise.resolve({
          status: "success",
          floor_id: 4,
          area_id: 21,
          area_name: "Conference",
          light_status: "Off",
          occupancy_status: "Unoccupied",
          zones: [],
          area_scenes: [],
          consumption: 0,
          savings: 0,
        })
      }
      if (path === "/floor/occupancy_status" || path === "/floor/energy_status") {
        return Promise.resolve({ status: "success", areas: [] })
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`))
    })

    const failed = await fetchAreaPanelData(21, 4, fallbackArea)
    expect(failed.light_status).toBe("Unknown")
    expect(failed.occupancy_status).toBe("Unknown")

    const recovered = await fetchAreaPanelData(21, 4, fallbackArea)
    expect(recovered.light_status).toBe("Off")
    expect(recovered.occupancy_status).toBe("Unoccupied")
    const liveStatusCalls = mockAuthGet.mock.calls.filter(
      ([path]) => path === "/area/full_area_status",
    )
    expect(liveStatusCalls).toHaveLength(2)
    for (const [, params] of liveStatusCalls) {
      expect(params).toEqual({ area_id: 21, live: 1 })
    }
  })

  it("cancels the live request and does not start fallback reads after the caller aborts", async () => {
    let requestSignal: AbortSignal | undefined
    mockAuthGet.mockImplementation((path: string, _params: unknown, options?: { signal?: AbortSignal }) => {
      if (path !== "/area/full_area_status") {
        return Promise.reject(new Error(`Unexpected request: ${path}`))
      }

      requestSignal = options?.signal
      return new Promise((_, reject) => {
        requestSignal?.addEventListener(
          "abort",
          () => {
            const abortError = new Error("Request aborted")
            abortError.name = "AbortError"
            reject(abortError)
          },
          { once: true },
        )
      })
    })

    const controller = new AbortController()
    const request = fetchAreaPanelData(21, 4, fallbackArea, controller.signal)
    controller.abort()

    await expect(request).rejects.toHaveProperty("name", "AbortError")
    expect(requestSignal?.aborted).toBe(true)
    expect(mockAuthPost).not.toHaveBeenCalled()
  })
})
