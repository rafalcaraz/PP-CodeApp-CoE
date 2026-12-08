import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

globalThis.ResizeObserver = class implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

window.matchMedia = (query) => ({
  matches: false, media: query, onchange: null,
  addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  dispatchEvent: () => false,
});

// Supply the layout visibility signals Tabster needs but JSDOM does not calculate.
document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1024, 768);
Object.defineProperty(HTMLElement.prototype, "offsetParent", {
  configurable: true,
  get(this: HTMLElement) {
    const style = window.getComputedStyle(this);
    if (!this.isConnected || this.hidden || style.position === "fixed" || style.display === "none") return null;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.hidden || window.getComputedStyle(node).display === "none") return null;
    }
    return this.parentElement;
  },
});
