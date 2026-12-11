/** Product input bound for footage, separate from the explainer kit's topic field. */
export const VIDEO_SCENE_MAX = 1500;

export function normalizeVideoScene(scene: unknown): string {
  return typeof scene === "string" ? scene.replace(/\s+/g, " ").trim() : "";
}
