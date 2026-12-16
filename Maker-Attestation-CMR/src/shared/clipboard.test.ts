import { afterEach, expect, it, vi } from "vitest";
import { copyEmailContent, copyText } from "./clipboard";

afterEach(() => vi.unstubAllGlobals());

it("offers the same complete email as HTML and plain text in one clipboard item", async () => {
  class EmailClipboardItem {
    readonly content: Record<string, Blob>;
    constructor(content: Record<string, Blob>) { this.content = content; }
  }
  const write = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("ClipboardItem", EmailClipboardItem);
  vi.stubGlobal("navigator", { clipboard: { write } });
  const html = "<p>A complete <strong>campaign message</strong>.</p>", plain = "A complete campaign message.";
  await copyEmailContent(html, plain);
  const [item] = write.mock.calls[0][0] as EmailClipboardItem[];
  const read = (blob: Blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
  expect(await read(item.content["text/html"])).toBe(html);
  expect(await read(item.content["text/plain"])).toBe(plain);
});

it("reports unsupported hosts and preserves permission failures rather than claiming success", async () => {
  vi.stubGlobal("navigator", {});
  await expect(copyEmailContent("<p>Message</p>", "Message")).rejects.toThrow("Use Copy plain text");
  await expect(copyText("Message")).rejects.toThrow("Clipboard access is unavailable");
  const failure = new Error("Permission denied");
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(failure) } });
  await expect(copyText("one@example.invalid; two@example.invalid")).rejects.toBe(failure);
});
