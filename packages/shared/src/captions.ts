// --- How long a spoken line stays on the caption bar ---
// Subtitle guides plan ~15–17 characters a second for native readers; we use 12
// so people reading in a second language can keep up, plus a moment to notice
// that a new line appeared. The server paces live persuasions with it too.

/** Milliseconds per character (≈ 12 characters a second). */
export const CAPTION_MS_PER_CHAR = 83;
/** Time to notice a new line before reading it. */
export const CAPTION_NOTICE_MS = 1500;
export const CAPTION_MIN_MS = 3000;
export const CAPTION_MAX_MS = 15000;

/** How long a caption stays on screen. */
export function captionMs(text: string): number {
  return Math.min(CAPTION_MAX_MS, Math.max(CAPTION_MIN_MS, CAPTION_NOTICE_MS + text.length * CAPTION_MS_PER_CHAR));
}
