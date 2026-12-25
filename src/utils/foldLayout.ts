export interface FoldLayoutInput {
  width: number;
  height: number;
  insetTop: number;
  insetLeft: number;
  insetRight: number;
}

export type FoldLayout = 'side' | 'top' | null;

/**
 * A folding phone keeps its clock and camera in one corner. When a page fills
 * the whole screen, as it does from the Home Screen, the system reports that as
 * one wide safe area: a column at the right, or a strip across the top.
 *
 * Other phones report less than 64px at the top, and the same on both sides
 * when they are held sideways, so nothing changes for them.
 */
export const getFoldLayout = ({
  width,
  height,
  insetTop,
  insetLeft,
  insetRight,
}: FoldLayoutInput): FoldLayout => {
  if (insetRight >= 64 && insetLeft < 20 && height >= 600) {
    return 'side';
  }

  if (insetTop >= 64 && width >= 600 && width <= 760 && height >= 800) {
    return 'top';
  }

  return null;
};
