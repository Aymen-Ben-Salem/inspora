// Where the focus goes once a control it was on has gone (a layer, a text block, your image, a saved design or a
// swatch deleted): never to the page's body, where a keyboard or a screen reader would have to start again.

type Find = () => Element | null | undefined | false;

/**
 * After the next frame (the list drawn again without the item), focuses the first of `candidates` that is on the page:
 * the next item, then the one before, then the list's heading or add control.
 */
export function focusSoon(candidates: readonly Find[]) {
  requestAnimationFrame(() => {
    for (const find of candidates) {
      const node = find();
      if (node instanceof HTMLElement && node.isConnected && !node.closest("[hidden]")) {
        node.focus();
        return;
      }
    }
  });
}

/**
 * The same for a list whose items are found by position (keyed by place, so the next one takes the gone one's place):
 * the item now at `at`, else the one before it, else `fallbacks`.
 */
export function focusAtSoon(items: () => readonly Element[], at: number, fallbacks: readonly Find[] = []) {
  focusSoon([() => items()[at], () => items()[at - 1], ...fallbacks]);
}
