import { useEffect, useImperativeHandle, useRef, type PointerEvent, type Ref } from 'react';
import { toBlob } from './photo.js';

export interface SignaturePadHandle {
  clear: () => void;
  read: () => Promise<Blob>;
}

/** White paper and dark ink in both themes: the picture is read later, by somebody else. */
const PAPER = '#FFFFFF';
const INK = '#101828';

export function SignaturePad({ onDrawn, ref }: { onDrawn: (drawn: boolean) => void; ref: Ref<SignaturePadHandle> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  const wipe = () => {
    const canvas = canvasRef.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen) return;
    canvas.width = canvas.clientWidth * 2;
    canvas.height = canvas.clientHeight * 2;
    pen.scale(2, 2);
    pen.fillStyle = PAPER;
    pen.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    Object.assign(pen, { strokeStyle: INK, lineWidth: 3, lineCap: 'round', lineJoin: 'round' });
  };
  useEffect(wipe, []);
  useImperativeHandle(ref, () => ({
    clear: () => { wipe(); onDrawn(false); },
    read: () => canvasRef.current ? toBlob(canvasRef.current, 'image/png') : Promise.reject(new Error('No paper')),
  }));

  const point = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const down = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = point(e);
  };
  const move = (e: PointerEvent) => {
    const pen = canvasRef.current?.getContext('2d');
    if (!last.current || !pen) return;
    const to = point(e);
    pen.beginPath();
    pen.moveTo(last.current.x, last.current.y);
    pen.lineTo(to.x, to.y);
    pen.stroke();
    last.current = to;
    onDrawn(true);
  };
  const up = () => { last.current = null; };

  return <canvas ref={canvasRef} className="drv-paper" aria-label="Sign here" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />;
}
