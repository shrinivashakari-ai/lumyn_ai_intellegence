import { getVisibleSidebarItemsWithPaths as basicSettingsItems } from "../variants/basic/customhooks/UseAuth";
import { getVisibleSidebarItemsWithPaths as advancedSettingsItems } from "../variants/advanced/customhooks/UseAuth";
import { getVisibleSidebarItemsWithPaths as legacyCustomizedSettingsItems } from "../variants/customized/customhooks/UseAuth";
import { SETTINGS_NAV_ITEMS } from "../variants/customized/lumyn/types/settings";
import {
  getSettingsSectionPath,
  parseSettingsSectionFromPath,
} from "../variants/customized/lumyn/lib/settingsRoute";

test.each([
  ["Basic", basicSettingsItems, "/intelligence"],
  ["Advanced", advancedSettingsItems, "/intelligence"],
  ["Legacy customized", legacyCustomizedSettingsItems, "/settings/intelligence"],
])("%s Settings exposes AI Intelligence", (_variant, getItems, path) => {
  expect(getItems("Admin")).toContainEqual({ label: "AI Intelligence", path });
});

test("Customized Settings exposes the in-page AI Intelligence section", () => {
  expect(SETTINGS_NAV_ITEMS).toContainEqual({
    id: "intelligence",
    label: "AI Intelligence",
  });
  expect(getSettingsSectionPath("intelligence")).toBe("/settings/intelligence");
  expect(parseSettingsSectionFromPath("/settings/intelligence")).toBe("intelligence");
});
