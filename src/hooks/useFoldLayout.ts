import { getFoldLayout } from '@app/utils/foldLayout';
import { useEffect } from 'react';

const ANCHORS = 'main h1, main h2, main li, main tr, main .slider-header';

const USER_INPUT = ['touchstart', 'wheel', 'keydown'] as const;

/**
 * Adapts the page to a folding phone.
 *
 * - Marks the document with `fold-side` or `fold-top` when the clock takes a
 *   corner of the page. CSS can use safe areas but can't branch on their size.
 * - Keeps what was at the top of the screen there when the phone is folded,
 *   unfolded or turned, as the page then gets a different height.
 */
const useFoldLayout = (): void => {
  useEffect(() => {
    const root = document.documentElement;
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)';
    document.body.append(probe);

    const updateLayout = () => {
      const style = getComputedStyle(probe);
      const layout = getFoldLayout({
        width: window.innerWidth,
        height: window.innerHeight,
        insetTop: parseFloat(style.paddingTop) || 0,
        insetLeft: parseFloat(style.paddingLeft) || 0,
        insetRight: parseFloat(style.paddingRight) || 0,
      });
      root.classList.toggle('fold-side', layout === 'side');
      root.classList.toggle('fold-top', layout === 'top');
    };

    let width = window.innerWidth;
    let anchor: { element: Element; top: number } | null = null;
    // Folding scrolls the page too. Only the user scrolling makes a new place,
    // or the page would drift a little each time the phone is folded.
    let userMoved = true;

    const onUserInput = () => {
      userMoved = true;
    };

    const rememberPlace = () => {
      if (!userMoved || window.innerWidth !== width) {
        return;
      }

      anchor = null;
      if (window.scrollY < 40) {
        return;
      }

      for (const element of document.querySelectorAll(ANCHORS)) {
        const { top, height } = element.getBoundingClientRect();
        if (
          height &&
          top >= 0 &&
          top < window.innerHeight &&
          (!anchor || top < anchor.top)
        ) {
          anchor = { element, top };
        }
      }
    };

    const onResize = () => {
      updateLayout();

      if (window.innerWidth === width) {
        return;
      }
      width = window.innerWidth;
      userMoved = false;

      const place = anchor;
      if (!place || !window.matchMedia('(pointer: coarse)').matches) {
        return;
      }
      // Wait until the new layout is on the screen.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (place.element.isConnected) {
            window.scrollBy(
              0,
              place.element.getBoundingClientRect().top - place.top
            );
          }
        })
      );
    };

    updateLayout();
    window.addEventListener('resize', onResize);
    window.addEventListener('scrollend', rememberPlace);
    for (const event of USER_INPUT) {
      window.addEventListener(event, onUserInput, { passive: true });
    }

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scrollend', rememberPlace);
      for (const event of USER_INPUT) {
        window.removeEventListener(event, onUserInput);
      }
      root.classList.remove('fold-side', 'fold-top');
      probe.remove();
    };
  }, []);
};

export default useFoldLayout;
