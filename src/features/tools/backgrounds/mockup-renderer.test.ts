import { expect, it } from "vitest";
import { effectSwitches } from "./mockup-effects";
import { effectsSource, sceneSource } from "./mockup-renderer";
import { stackEffect } from "./mockup-state";

// Windows' D3D compiler inlines every scene read; one program with all looks and effects froze the browser.
// The real check is linking on a GPU; these keep the structure that makes each program small.
it("builds one scene program per family", () => {
  const families = ["mesh", "silk", "curtains", "radial", "paper", "contours"];
  families.forEach((family, mode) => expect(sceneSource(mode)).toContain(`#define FAMILY ${family}\n`));
  expect(sceneSource(0)).not.toContain("uFx");
});

it("reads the scene pass in the effects program instead of drawing the looks again", () => {
  const source = effectsSource(effectSwitches([stackEffect("card"), stackEffect("prism")]));
  expect(source).toContain("uniform sampler2D uScene;");
  expect(source).not.toMatch(/vec3 (mesh|silk|curtains|radial|paper|contours)\(/);
  expect(source).not.toMatch(/bool on\(int/);
});
