import { expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OutreachEditor } from "./OutreachEditor";

const document = {
  type: "doc", content: [{
    type: "paragraph", content: [{ type: "text", text: "Important campaign context", marks: [{ type: "bold" }, { type: "highlight" }] }],
  }],
};

it("loads saved formatting in the constrained editor without images or raw HTML controls", async () => {
  const onChange = vi.fn();
  render(<OutreachEditor value={document} disabled={false} onChange={onChange} />);
  const message = await screen.findByRole("textbox", { name: "Email message" });
  expect(within(message).getByText("Important campaign context")).toBeInTheDocument();
  expect(message.querySelector("strong mark, mark strong")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Highlight" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /image|raw html/i })).not.toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
});

it("rejects a non-HTTPS link rather than adding an unsafe editor mark", async () => {
  const user = userEvent.setup();
  render(<OutreachEditor value={document} disabled={false} onChange={vi.fn()} />);
  await screen.findByRole("textbox", { name: "Email message" });
  await user.type(screen.getByRole("textbox", { name: "HTTPS link" }), "javascript:alert(1)");
  await user.click(screen.getByRole("button", { name: "Apply link to selection" }));
  expect(await screen.findByText("Use an HTTPS link without credentials.")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Email message" }).querySelector("a")).toBeNull();
});

it("makes the editor and formatting actions read-only while a campaign cannot be edited", async () => {
  render(<OutreachEditor value={document} disabled onChange={vi.fn()} />);
  const message = await screen.findByRole("textbox", { name: "Email message" });
  expect(message).toHaveAttribute("contenteditable", "false");
  expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "HTTPS link" })).toBeDisabled();
});
