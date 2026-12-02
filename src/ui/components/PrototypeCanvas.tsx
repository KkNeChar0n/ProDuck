import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CanvasCamera,
  CanvasGesture,
  SurfaceBounds,
} from "../../contracts/workbench";
import { fitCamera, zoomCamera } from "../../prototypes/canvas-camera";
import { desktop, errorText } from "../bridge";
export function PrototypeCanvas({
  projectId,
  versionId,
  ready,
  visible,
  viewport,
  title,
  picking,
  onDrag,
  onError,
}: {
  projectId: string;
  versionId: string;
  ready: boolean;
  visible: boolean;
  viewport?: { width: number; height: number };
  title?: string;
  picking: boolean;
  onDrag: () => void;
  onError: (message: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    cameraRef = useRef<CanvasCamera>({
      x: 0,
      y: 0,
      zoom: 0.5,
      width: 1440,
      height: 900,
      dragging: false,
    }),
    areaRef = useRef<SurfaceBounds>({ x: 0, y: 0, width: 800, height: 600 }),
    initialized = useRef(false),
    pointer = useRef<{ x: number; y: number } | null>(null);
  const [camera, setCamera] = useState(cameraRef.current),
    [space, setSpace] = useState(false);
  const update = useCallback((next: CanvasCamera) => {
    const value = {
      ...next,
      x: Math.max(-100000, Math.min(100000, next.x)),
      y: Math.max(-100000, Math.min(100000, next.y)),
    };
    cameraRef.current = value;
    setCamera(value);
  }, []);
  const measure = useCallback(() => {
    const node = root.current;
    if (!node) return null;
    const box = node.getBoundingClientRect();
    const left = document
        .querySelector(".canvas-layout .sidebar")
        ?.getBoundingClientRect(),
      right = document
        .querySelector(".canvas-layout .agent-panel")
        ?.getBoundingClientRect();
    const x =
      left && left.width > 0
        ? Math.max(box.left, left.right + 12)
        : box.left + 16;
    const edge =
      right && right.width > 0
        ? Math.min(box.right, right.left - 12)
        : box.right - 16;
    const area = {
      x: x - box.left,
      y: 32,
      width: Math.max(0, edge - x),
      height: Math.max(0, box.height - 110),
    };
    areaRef.current = area;
    node.style.setProperty("--canvas-center", `${area.x + area.width / 2}px`);
    return { area, box };
  }, []);
  const sync = useCallback(() => {
    const measured = measure();
    if (!measured || !ready || !visible) {
      void desktop().workbench.hide();
      return;
    }
    const { area, box } = measured,
      c = cameraRef.current;
    if (area.width < 1 || area.height < 1) {
      void desktop().workbench.hide();
      return;
    }
    void desktop()
      .workbench.showPrototype(
        projectId,
        {
          x: box.left + area.x,
          y: box.top + area.y,
          width: area.width,
          height: area.height,
        },
        { ...c, x: c.x - area.x, y: c.y - area.y },
      )
      .catch((e) => onError(errorText(e)));
  }, [projectId, ready, visible, measure, onError]);
  useEffect(() => {
    const width = Math.max(320, Math.min(3840, viewport?.width ?? 1440)),
      height = Math.max(240, Math.min(2160, viewport?.height ?? 900));
    const changed =
      width !== cameraRef.current.width || height !== cameraRef.current.height;
    const c = { ...cameraRef.current, width, height };
    const m = measure();
    if (m && (!initialized.current || changed)) {
      initialized.current = true;
      update(fitCamera(c, m.area));
    }
  }, [viewport?.width, viewport?.height, measure, update]);
  useEffect(() => {
    sync();
    const resize = new ResizeObserver(sync);
    if (root.current) resize.observe(root.current);
    for (const selector of [".sidebar", ".agent-panel"]) {
      const panel = document.querySelector(selector);
      if (panel) resize.observe(panel);
    }
    const app = document.querySelector(".app");
    const mutation = new MutationObserver(sync);
    if (app)
      mutation.observe(app, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", sync);
    return () => {
      resize.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", sync);
      void desktop().workbench.hide();
    };
  }, [sync, versionId]);
  useEffect(() => {
    sync();
  }, [camera, sync]);
  useEffect(() => {
    if (picking && cameraRef.current.dragging)
      update({ ...cameraRef.current, dragging: false });
  }, [picking, update]);
  useEffect(
    () =>
      desktop().workbench.onCanvasGesture((gesture: CanvasGesture) => {
        if (!visible || !ready) return;
        const c = cameraRef.current;
        if (gesture.kind === "pan")
          update({ ...c, x: c.x + gesture.dx, y: c.y + gesture.dy });
        else {
          const box = root.current!.getBoundingClientRect();
          update(
            zoomCamera(c, c.zoom * Math.exp(-gesture.delta * 0.002), {
              x: gesture.x - box.x,
              y: gesture.y - box.y,
            }),
          );
        }
      }),
    [visible, ready, update],
  );
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest(".canvas-controls")) return;
      e.preventDefault();
      const c = cameraRef.current;
      const r = node.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey)
        update(
          zoomCamera(c, c.zoom * Math.exp(-e.deltaY * 0.002), {
            x: e.clientX - r.x,
            y: e.clientY - r.y,
          }),
        );
      else update({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [update]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !(e.target as HTMLElement)?.closest(
          'input,textarea,select,[contenteditable="true"]',
        )
      ) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = () => {
      setSpace(false);
      pointer.current = null;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", up);
    };
  }, []);
  const zoom = (scale: number) => {
    const area = measure()?.area ?? areaRef.current;
    update(
      zoomCamera(cameraRef.current, scale, {
        x: area.x + area.width / 2,
        y: area.y + area.height / 2,
      }),
    );
  };
  return (
    <div
      ref={root}
      className={`prototype-canvas ${camera.dragging || space ? "is-panning" : ""}`}
      aria-label="原型画布"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest(".canvas-controls")) return;
        if (e.button === 0 || e.button === 1) {
          pointer.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }
      }}
      onPointerMove={(e) => {
        if (!pointer.current) return;
        const c = cameraRef.current;
        update({
          ...c,
          x: c.x + e.clientX - pointer.current.x,
          y: c.y + e.clientY - pointer.current.y,
        });
        pointer.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={() => {
        pointer.current = null;
      }}
      onPointerCancel={() => {
        pointer.current = null;
      }}
    >
      {versionId ? (
        <div
          className="prototype-artboard"
          data-zoom={camera.zoom}
          style={{
            width: camera.width,
            height: camera.height,
            transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`,
          }}
        >
          <span className="artboard-label">
            {title || "原型"} · {camera.width} × {camera.height}
          </span>
          {!ready && <p>正在载入原型…</p>}
        </div>
      ) : (
        <div className="canvas-start">
          <h2>你的原型画布</h2>
          <p>在右侧提交交接资料，或跳过后直接从源码开始。</p>
        </div>
      )}
      <div className="canvas-controls" role="toolbar" aria-label="画布工具">
        <button
          aria-label="拖动画布"
          aria-pressed={camera.dragging}
          onClick={() => {
            if (!camera.dragging) onDrag();
            update({
              ...cameraRef.current,
              dragging: !cameraRef.current.dragging,
            });
          }}
        >
          {camera.dragging ? "拖动中" : "✥ 拖动"}
        </button>
        <span className="canvas-divider" />
        <button aria-label="缩小画布" onClick={() => zoom(camera.zoom / 1.2)}>
          −
        </button>
        <span className="canvas-scale" aria-label="画布缩放比例">
          {Math.round(camera.zoom * 100)}%
        </span>
        <button aria-label="放大画布" onClick={() => zoom(camera.zoom * 1.2)}>
          ＋
        </button>
        <button onClick={() => zoom(1)}>100%</button>
        <button
          onClick={() => {
            const m = measure();
            if (m) update(fitCamera(cameraRef.current, m.area));
          }}
        >
          适应画布
        </button>
        <span className="canvas-help">空格拖动 · ⌘/Ctrl + 滚轮缩放</span>
      </div>
    </div>
  );
}
