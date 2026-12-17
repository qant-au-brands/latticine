import {useEffect, useState} from 'react';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

const CHANGED = 'latticine-theme';
const REMEMBERED = 'latticine.theme';

/**
 * Sets the page's theme: `system` follows the computer's setting, `light` and `dark` override
 * it through `data-theme` on the root. The choice is kept in the browser too, so the next load
 * starts in it before the settings arrive from the server.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  try {
    localStorage.setItem(REMEMBERED, theme);
  } catch {
    // Storage can be off; the server's settings still apply on the next load.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** The theme this browser last used, if any. */
export function rememberedTheme(): Theme | null {
  try {
    const theme = localStorage.getItem(REMEMBERED);
    return THEMES.includes(theme as Theme) ? (theme as Theme) : null;
  } catch {
    return null;
  }
}

/**
 * A number that changes whenever the colours may have: the theme set here, or the computer's
 * own light or dark setting. Charts read their colours when drawn, so they redraw on it.
 */
export function useThemeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion(v => v + 1);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', bump);
    window.addEventListener(CHANGED, bump);
    return () => {
      media.removeEventListener('change', bump);
      window.removeEventListener(CHANGED, bump);
    };
  }, []);
  return version;
}
