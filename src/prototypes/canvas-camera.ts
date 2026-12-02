import type { CanvasCamera, SurfaceBounds } from "../contracts/workbench.js";
export function zoomCamera(
  camera: CanvasCamera,
  zoom: number,
  anchor: { x: number; y: number },
): CanvasCamera {
  const next = Math.max(0.2, Math.min(2, zoom)),
    ratio = next / camera.zoom;
  return {
    ...camera,
    zoom: next,
    x: anchor.x - (anchor.x - camera.x) * ratio,
    y: anchor.y - (anchor.y - camera.y) * ratio,
  };
}
export function fitCamera(
  camera: CanvasCamera,
  area: SurfaceBounds,
): CanvasCamera {
  const zoom = Math.max(
    0.2,
    Math.min(
      1,
      (area.width - 64) / camera.width,
      (area.height - 80) / camera.height,
    ),
  );
  return {
    ...camera,
    zoom,
    x: area.x + (area.width - camera.width * zoom) / 2,
    y: area.y + (area.height - camera.height * zoom) / 2,
  };
}
export function validCamera(camera: CanvasCamera): boolean {
  return (
    !!camera &&
    [camera.x, camera.y, camera.zoom, camera.width, camera.height].every(
      Number.isFinite,
    ) &&
    Math.abs(camera.x) <= 100000 &&
    Math.abs(camera.y) <= 100000 &&
    camera.zoom >= 0.2 &&
    camera.zoom <= 2 &&
    camera.width >= 320 &&
    camera.width <= 3840 &&
    camera.height >= 240 &&
    camera.height <= 2160 &&
    typeof camera.dragging === "boolean"
  );
}
