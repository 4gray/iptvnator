/**
 * Analogue static on a small canvas, stretched by `image-rendering: pixelated`.
 * One drawing routine for the 404 screen and for every channel change.
 */
export function drawStatic(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const frame = context.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < frame.data.length; i += 4) {
    const grey = Math.random() * 190;
    frame.data[i] = grey;
    frame.data[i + 1] = grey;
    frame.data[i + 2] = grey + 12;
    frame.data[i + 3] = 255;
  }
  context.putImageData(frame, 0, 0);
}

const BURST_FRAMES = 6;
const FRAME_MS = 42;

/**
 * Covers a screen with static for about 250 ms, the length of a channel
 * change. Timer-driven and self-ending, so an idle page schedules nothing.
 */
export function burstStatic(canvas: HTMLCanvasElement | null): void {
  if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let frame = 0;
  window.clearInterval(Number(canvas.dataset.timer));
  const step = () => {
    drawStatic(canvas);
    canvas.style.opacity = String(0.85 * (1 - frame / BURST_FRAMES));
    frame += 1;
    if (frame > BURST_FRAMES) {
      window.clearInterval(Number(canvas.dataset.timer));
      canvas.style.opacity = '0';
    }
  };
  step();
  canvas.dataset.timer = String(window.setInterval(step, FRAME_MS));
}
