import { createRef } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
import { expect, it, vi } from "vitest";
import { Disclosure } from "./Disclosure";

it("preserves native refs, controlled expansion and lazy-load toggle callbacks", async () => {
  const ref = createRef<HTMLDetailsElement>();
  const toggle = vi.fn();
  const view = render(<FluentProvider theme={webLightTheme}>
    <Disclosure ref={ref} summary="Original query and captured scope" onToggle={toggle}>Captured scope</Disclosure>
  </FluentProvider>);
  expect(ref.current).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("Original query and captured scope"));
  await waitFor(() => expect(toggle).toHaveBeenCalled());
  expect(ref.current).toHaveAttribute("open");
  view.rerender(<FluentProvider theme={webLightTheme}>
    <Disclosure ref={ref} open={false} summary="Original query and captured scope">Captured scope</Disclosure>
  </FluentProvider>);
  expect(ref.current).not.toHaveAttribute("open");
});
