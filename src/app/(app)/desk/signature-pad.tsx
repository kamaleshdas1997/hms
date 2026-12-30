"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Undo2 } from "lucide-react";
import { Button } from "@/components/ui";

type Point = { x: number; y: number };

/**
 * A box to sign in with a finger or a stylus. It gives back a small PNG (the lines in black, the rest clear) each time a
 * stroke ends, or null when the box is empty. Clear empties it, and Undo takes the last stroke back.
 */
export function SignaturePad({ onChange, label = "Signature" }: { onChange: (png: Uint8Array | null) => void; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Point[][]>([]);
  const drawing = useRef(false);
  const [count, setCount] = useState(0);

  const paint = useCallback(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineWidth = Math.max(2, c.width / 300);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
    for (const stroke of strokes.current) {
      ctx.beginPath();
      stroke.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x * c.width, p.y * c.height) : ctx.lineTo(p.x * c.width, p.y * c.height)));
      if (stroke.length === 1) ctx.lineTo(stroke[0]!.x * c.width + 0.1, stroke[0]!.y * c.height);
      ctx.stroke();
    }
  }, []);

  // The drawing surface has the pixels of the box on the screen, so that lines are sharp.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const box = c.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.max(300, Math.round(box.width * ratio));
      c.height = Math.round(c.width * 0.4);
      paint();
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [paint]);

  const publish = useCallback(() => {
    const c = canvas.current;
    setCount(strokes.current.length);
    if (!c || strokes.current.length === 0) return onChange(null);
    c.toBlob(async (blob) => onChange(blob ? new Uint8Array(await blob.arrayBuffer()) : null), "image/png");
  }, [onChange]);

  const at = (e: React.PointerEvent): Point => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };

  return (
    <div>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${label}: draw with a finger or a stylus`}
        className="block h-auto w-full touch-none rounded-lg border border-input bg-white"
        style={{ aspectRatio: "5 / 2" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          strokes.current.push([at(e)]);
          paint();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          strokes.current[strokes.current.length - 1]!.push(at(e));
          paint();
        }}
        onPointerUp={() => { if (drawing.current) { drawing.current = false; publish(); } }}
        onPointerCancel={() => { if (drawing.current) { drawing.current = false; publish(); } }}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="secondary" type="button" disabled={count === 0} onClick={() => { strokes.current.pop(); paint(); publish(); }}>
          <Undo2 className="size-4" aria-hidden="true" />Undo
        </Button>
        <Button variant="secondary" type="button" disabled={count === 0} onClick={() => { strokes.current = []; paint(); publish(); }}>
          <Eraser className="size-4" aria-hidden="true" />Clear
        </Button>
      </div>
    </div>
  );
}
