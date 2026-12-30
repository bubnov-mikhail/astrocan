import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { clampRegion, clampRegionAspect, type RegionRect } from "./region";

type Handle = "nw" | "ne" | "se" | "sw";

type Drag =
  | { kind: "move"; startX: number; startY: number; rect: RegionRect }
  | { kind: "resize"; handle: Handle; startX: number; startY: number; rect: RegionRect };

const HANDLES: Handle[] = ["nw", "ne", "se", "sw"];

type Props = {
  rect: RegionRect;
  frameW: number;
  frameH: number;
  onChange: (rect: RegionRect) => void;
  onActivate: () => void;
};

function framePoint(
  event: { clientX: number; clientY: number },
  node: HTMLElement,
  frameW: number,
  frameH: number,
) {
  const box = node.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) / Math.max(1, box.width)) * frameW,
    y: ((event.clientY - box.top) / Math.max(1, box.height)) * frameH,
  };
}

function resizeRect(rect: RegionRect, handle: Handle, dx: number, dy: number): RegionRect {
  const aspect = rect.w / Math.max(1, rect.h);
  const anchorX = handle.includes("w") ? rect.x + rect.w : rect.x;
  const anchorY = handle.includes("n") ? rect.y + rect.h : rect.y;
  const movingX = handle.includes("w") ? rect.x + dx : rect.x + rect.w + dx;
  const movingY = handle.includes("n") ? rect.y + dy : rect.y + rect.h + dy;
  let w = Math.abs(movingX - anchorX);
  let h = Math.abs(movingY - anchorY);
  if (w / aspect >= h) h = w / aspect;
  else w = h * aspect;
  return {
    x: movingX >= anchorX ? anchorX : anchorX - w,
    y: movingY >= anchorY ? anchorY : anchorY - h,
    w,
    h,
  };
}

export function RegionOverlay({ rect, frameW, frameH, onChange, onActivate }: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const draggedRef = useRef(false);
  const pressRef = useRef<{ x: number; y: number } | null>(null);

  const begin = (event: ReactPointerEvent<HTMLElement>, drag: Drag) => {
    event.preventDefault();
    event.stopPropagation();
    draggedRef.current = false;
    dragRef.current = drag;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail for synthetic pointers; window listeners still finish the drag.
    }
  };

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      const root = rootRef.current;
      if (!drag || !root) return;
      const point = framePoint(event, root, frameW, frameH);
      const dx = point.x - drag.startX;
      const dy = point.y - drag.startY;
      if (Math.hypot(dx, dy) > 2) draggedRef.current = true;
      if (drag.kind === "move") {
        onChange(clampRegion({ ...drag.rect, x: drag.rect.x + dx, y: drag.rect.y + dy }, frameW, frameH));
        return;
      }
      onChange(
        clampRegionAspect(
          resizeRect(drag.rect, drag.handle, dx, dy),
          frameW,
          frameH,
          drag.rect.w / Math.max(1, drag.rect.h),
        ),
      );
    };
    const end = () => {
      dragRef.current = null;
      window.setTimeout(() => {
        draggedRef.current = false;
      }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [frameW, frameH, onChange]);

  return (
    <div ref={rootRef} className="region-overlay">
      <div
        className="region-box"
        role="button"
        tabIndex={0}
        aria-label="Закрепить область"
        style={{
          left: `${(rect.x / frameW) * 100}%`,
          top: `${(rect.y / frameH) * 100}%`,
          width: `${(rect.w / frameW) * 100}%`,
          height: `${(rect.h / frameH) * 100}%`,
        }}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          pressRef.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          const press = pressRef.current;
          pressRef.current = null;
          if (!press || (event.target as HTMLElement).closest("button")) return;
          if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
          event.stopPropagation();
          onActivate();
        }}
        onPointerCancel={() => {
          pressRef.current = null;
        }}
        onClick={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onActivate();
          }
        }}
      >
        <button
          type="button"
          className="region-move"
          aria-label="Переместить область"
          onPointerDown={(event) => {
            const root = rootRef.current;
            if (!root) return;
            const point = framePoint(event, root, frameW, frameH);
            begin(event, { kind: "move", startX: point.x, startY: point.y, rect });
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 11V4.5M12 4.5 9.6 6.9M12 4.5 14.4 6.9" />
            <path d="M12 13v6.5M12 19.5 9.6 17.1M12 19.5 14.4 17.1" />
            <path d="M11 12H4.5M4.5 12 6.9 9.6M4.5 12 6.9 14.4" />
            <path d="M13 12h6.5M19.5 12 17.1 9.6M19.5 12 17.1 14.4" />
          </svg>
        </button>
        {HANDLES.map((handle) => (
          <button
            key={handle}
            type="button"
            className={`region-handle ${handle}`}
            aria-label="Изменить размер области"
            onPointerDown={(event) => {
              const root = rootRef.current;
              if (!root) return;
              const point = framePoint(event, root, frameW, frameH);
              begin(event, { kind: "resize", handle, startX: point.x, startY: point.y, rect });
            }}
            onClick={(event) => event.stopPropagation()}
          />
        ))}
      </div>
    </div>
  );
}
