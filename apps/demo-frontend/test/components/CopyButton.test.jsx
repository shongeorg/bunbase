import { afterEach, describe, expect, test, jest } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CopyButton } from "../../src/components/ui/CopyButton";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const originalExecCommand = document.execCommand;

function setClipboard(clipboard) {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true, writable: true });
}

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else delete navigator.clipboard;
  document.execCommand = originalExecCommand;
});

describe("CopyButton", () => {
  test("copies the value via the clipboard API and shows Copied feedback", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const onCopy = jest.fn();

    render(<CopyButton value="secret-value" label="Copy key" onCopy={onCopy} />);
    const button = screen.getByRole("button", { name: "Copy key" });

    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith("secret-value");
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Copied")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("button", { name: "Copy key" })).toBeInTheDocument(), {
      timeout: 2500,
    });
  });

  test("falls back to execCommand when the clipboard API is unavailable", async () => {
    setClipboard(undefined);
    const execCommand = jest.fn().mockReturnValue(true);
    document.execCommand = execCommand;

    render(<CopyButton value="fallback-value" label="Copy" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(screen.getByText("Copied")).toBeInTheDocument());
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  test("shows a failure state when both copy strategies fail", async () => {
    setClipboard({ writeText: jest.fn().mockRejectedValue(new Error("denied")) });
    document.execCommand = jest.fn().mockReturnValue(false);

    render(<CopyButton value="nope" label="Copy" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(screen.getByText("Copy failed")).toBeInTheDocument(), { timeout: 2500 });
  });

  test("does nothing when disabled", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    render(<CopyButton value="x" label="Copy" disabled />);
    const button = screen.getByRole("button", { name: "Copy" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(writeText).not.toHaveBeenCalled();
  });
});
