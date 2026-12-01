export function detectWebGL2Support(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return true;
  }
  try {
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false });
    return Boolean(gl2);
  } catch {
    return false;
  }
}
