/** What a key pressed on a tab of the strip leads to: the focus on another tab, or the tab closed. */
export type TabKey = {focus: number} | {close: number};

/**
 * The keys of the tab strip. Left and Right move along it and round its ends, Home and End go to
 * its ends, and Delete closes the tab in focus. Any other key is not the strip's: Enter and Space
 * open the tab in focus, which a button does by itself.
 */
export function tabKey(key: string, index: number, count: number): TabKey | null {
  switch (key) {
    case 'ArrowRight':
      return {focus: (index + 1) % count};
    case 'ArrowLeft':
      return {focus: (index + count - 1) % count};
    case 'Home':
      return {focus: 0};
    case 'End':
      return {focus: count - 1};
    case 'Delete':
      return {close: index};
    default:
      return null;
  }
}

/**
 * Where in the strip the tab is that takes the place of one closed at `index`, with `left` tabs
 * left: the one that followed it, or the last when the last was closed. None when no tab is left.
 */
export function takesPlace(index: number, left: number): number | null {
  return left === 0 ? null : Math.min(index, left - 1);
}
