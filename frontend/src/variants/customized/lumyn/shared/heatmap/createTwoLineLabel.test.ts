import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { createTwoLineLabel } from "./createTwoLineLabel.ts"

describe("createTwoLineLabel", () => {
  it("returns no lines for blank, null, or whitespace names", () => {
    assert.deepEqual(createTwoLineLabel("", 80), [])
    assert.deepEqual(createTwoLineLabel("   ", 80), [])
    assert.deepEqual(createTwoLineLabel(null, 80), [])
    assert.deepEqual(createTwoLineLabel(undefined, 80), [])
  })

  it("keeps a name with no space on one line", () => {
    assert.deepEqual(createTwoLineLabel("WS_1", 80), ["WS_1"])
    assert.deepEqual(createTwoLineLabel("ws_4", 80), ["WS_4"])
  })

  it("splits on the first space only and uppercases", () => {
    assert.deepEqual(createTwoLineLabel("Conference Room", 80), ["CONFERENCE", "ROOM"])
    assert.deepEqual(createTwoLineLabel("Passage HS-1", 80), ["PASSAGE", "HS-1"])
    assert.deepEqual(createTwoLineLabel("WS_1 NEAR ENTRY", 80), ["WS_1", "NEAR ENTRY"])
  })

  it("splits OS tokens onto the second line and hyphenates spaces", () => {
    assert.deepEqual(createTwoLineLabel("PB OS-24", 80), ["PB", "OS-24"])
    assert.deepEqual(createTwoLineLabel("Room OS 19", 80), ["ROOM", "OS-19"])
    assert.deepEqual(createTwoLineLabel("Bay OS-14/16", 80), ["BAY", "OS-14/16"])
  })

  it("keeps a name that is only an OS token on one line", () => {
    assert.deepEqual(createTwoLineLabel("OS-14", 80), ["OS-14"])
    assert.deepEqual(createTwoLineLabel("OS 19", 80), ["OS-19"])
    assert.deepEqual(createTwoLineLabel("OS-14/16", 80), ["OS-14/16"])
  })

  it("clips by room size without adding an ellipsis", () => {
    const longName = "SUPERCALIFRAGILISTIC EXPIALIDOCIOUS EXTRA"
    assert.deepEqual(createTwoLineLabel(longName, 20), ["SUPERCALIFRA", "EXPIALIDOC"])
    assert.deepEqual(createTwoLineLabel(longName, 40), ["SUPERCALIFRAGILIST", "EXPIALIDOCIOUS "])
    assert.deepEqual(createTwoLineLabel(longName, 80), ["SUPERCALIFRAGILISTIC", "EXPIALIDOCIOUS EXTRA"])
    assert.ok(!createTwoLineLabel(longName, 20).some((line) => line.includes("…")))
    assert.ok(!createTwoLineLabel(longName, 20).some((line) => line.includes("...")))
  })
})
