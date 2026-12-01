import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  assignmentToSceneZoneDraft,
  buildSceneEditDetails,
  getChangedSceneDrafts,
  mapSceneAssignmentsToDrafts,
} from "./sceneEditing.ts"
import type { SceneAssignment, SceneZoneDraft } from "../types/areaConfiguration"

const whiteTuneAssignment: SceneAssignment = {
  assignment_href: "/whitetuninglevelassignment/15",
  zone_id: 7,
  zone_type: "whitetune",
  zone_name: "Kitchen",
  Level: 65,
  FadeTime: "PT2S",
  DelayTime: "PT0S",
  WhiteTuningLevel: { Kelvin: 3500 },
}

function draft(overrides: Partial<SceneZoneDraft> = {}): SceneZoneDraft {
  return {
    zoneId: 7,
    assignmentHref: "/dimmedlevelassignment/15",
    zoneType: "dimmed",
    zoneName: "Kitchen",
    level: 65,
    fadeTime: "02",
    delayTime: "00",
    ...overrides,
  }
}

describe("scene editing", () => {
  it("maps the scene assignment values into a zone-ID keyed draft", () => {
    assert.deepEqual(assignmentToSceneZoneDraft(whiteTuneAssignment), {
      zoneId: 7,
      assignmentHref: "/whitetuninglevelassignment/15",
      zoneType: "whitetune",
      zoneName: "Kitchen",
      level: 65,
      fadeTime: "02",
      delayTime: "00",
      kelvin: 3500,
    })
  })

  it("rejects scene assignments without a zone ID or with duplicate zone IDs", () => {
    assert.throws(
      () =>
        assignmentToSceneZoneDraft({
          ...whiteTuneAssignment,
          zone_id: null,
        }),
      /missing a valid zone ID/,
    )
    assert.throws(
      () => mapSceneAssignmentsToDrafts([whiteTuneAssignment, whiteTuneAssignment]),
      /duplicate zone ID 7/,
    )
  })

  it("selects only changed drafts by zone ID", () => {
    const unchanged = draft()
    const changed = draft({ zoneId: 8, level: 30 })
    assert.deepEqual(getChangedSceneDrafts([unchanged, changed], [unchanged, draft({ zoneId: 8 })]), [
      changed,
    ])
  })

  it("treats White Tuning brightness changes as scene edits", () => {
    const saved = draft({ zoneType: "whitetune", level: 65, kelvin: 3500 })
    const brightnessChanged = { ...saved, level: 55 }

    assert.deepEqual(getChangedSceneDrafts([brightnessChanged], [saved]), [
      brightnessChanged,
    ])
  })

  it("creates the existing zone-specific payloads including White Tuning brightness", () => {
    assert.deepEqual(
      buildSceneEditDetails([
        draft({ zoneType: "switched", level: 100 }),
        draft({ zoneType: "dimmed", level: 35 }),
        draft({
          zoneType: "whitetune",
          level: 65,
          fadeTime: "05",
          delayTime: "10",
          kelvin: 3500,
        }),
      ]),
      [
        {
          zone_type: "switched",
          assignment_href: "/dimmedlevelassignment/15",
          SwitchedLevel: "On",
        },
        {
          zone_type: "dimmed",
          assignment_href: "/dimmedlevelassignment/15",
          Level: 35,
          FadeTime: "02 s",
          DelayTime: "00 s",
        },
        {
          zone_type: "whitetune",
          assignment_href: "/dimmedlevelassignment/15",
          Level: 65,
          FadeTime: "05 s",
          DelayTime: "10 s",
          WhiteTuningLevel: { Kelvin: 3500 },
        },
      ],
    )
  })
})
