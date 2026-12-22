export function isFullscreen(): boolean {
  return document.fullscreenElement != null;
}

export async function toggleFullscreen(): Promise<void> {
  try {
    if (isFullscreen()) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    // Portrait is a first-class layout, so hold whichever way the player is already
    // holding the phone rather than forcing landscape.
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    const current = orientation?.type ?? '';
    const lock = current.startsWith('portrait') ? 'portrait' : current ? 'landscape' : null;
    if (lock) await orientation.lock?.(lock).catch(() => undefined);
  } catch {
    // iPhone Safari has no element fullscreen; the manifest's display mode covers
    // home-screen installs there.
  }
}

/**
 * iPhone Safari never enables element fullscreen; iPad Safari does from 16.4, so the
 * feature check covers both. iPhones fall back to the manifest's display mode on
 * home-screen installs.
 */
export function fullscreenAvailable(): boolean {
  return document.fullscreenEnabled === true;
}
