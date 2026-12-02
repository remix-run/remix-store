const failedFrameUrls = new Set<string>();
const listeners = new Set<(url: string) => void>();

function normalizeFrameUrl(src: string): string {
  return new URL(src, location.href).href;
}

export function clearFrameError(src: string): void {
  failedFrameUrls.delete(normalizeFrameUrl(src));
}

export function recordFrameError(src: string): void {
  let url = normalizeFrameUrl(src);
  failedFrameUrls.add(url);
  for (let listener of listeners) listener(url);
}

export function hasFrameError(src: string): boolean {
  return failedFrameUrls.has(normalizeFrameUrl(src));
}

export function onFrameError(
  src: string,
  callback: () => void,
  signal: AbortSignal,
): void {
  let target = normalizeFrameUrl(src);
  let listener = (url: string) => {
    if (url === target) callback();
  };
  listeners.add(listener);
  signal.addEventListener("abort", () => listeners.delete(listener), {
    once: true,
  });
}
