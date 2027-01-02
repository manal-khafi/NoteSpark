// Opening the browser's print window. No React import, so `node --test` can load it.

type PrintWindow = Pick<Window, "addEventListener" | "removeEventListener"> & {
  print?: () => void;
  matchMedia?: (query: string) => MediaQueryList;
};

// True once the browser says it is printing; false when it can't print, or when nothing happens
// (some installed apps and in-app browsers have a print() that does nothing). Call it directly
// from a tap: Safari refuses to print after a wait.
export function openPrint(win: PrintWindow, waitMs = 3000): Promise<boolean> {
  if (typeof win.print !== "function") return Promise.resolve(false);
  return new Promise((resolve) => {
    const media = win.matchMedia?.("print");
    const finish = (opened: boolean) => {
      clearTimeout(timer);
      win.removeEventListener("beforeprint", started);
      media?.removeEventListener?.("change", started);
      resolve(opened);
    };
    const started = () => finish(true);
    const timer = setTimeout(() => finish(false), waitMs);
    win.addEventListener("beforeprint", started);
    media?.addEventListener?.("change", started);
    try {
      win.print!();
    } catch {
      finish(false);
    }
  });
}

// Chrome, Edge and Firefox print the page's address and the date in the page margin. Without a
// margin there is no room for them, so PrintNote leaves its own space instead. Safari has them
// off by default, and doesn't reliably repeat that space on every page: it keeps real margins.
export const pageMargin = (vendor: string) => (vendor.startsWith("Apple") ? "18mm" : "0");
