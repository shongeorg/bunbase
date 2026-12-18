import { describe, expect, test, jest } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { Modal } from "../../src/components/ui/Modal";

describe("Modal", () => {
  test("stays closed until open is true and then shows dialog content", () => {
    const { container, rerender } = render(
      <Modal open={false} onClose={() => {}} title="Create key">
        <p>Body content</p>
      </Modal>,
    );

    const dialog = container.querySelector("dialog");
    expect(dialog.open).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(
      <Modal open onClose={() => {}} title="Create key">
        <p>Body content</p>
      </Modal>,
    );
    expect(dialog.open).toBe(true);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Create key" })).toBeInTheDocument();
  });

  test("renders description, footer, size modifier and test id with ARIA wiring", () => {
    render(
      <Modal
        open
        onClose={() => {}}
        title="Delete project"
        description="This action cannot be undone."
        size="lg"
        testId="delete-modal"
        footer={<button type="button">Confirm</button>}
      >
        <p>Are you sure?</p>
      </Modal>,
    );

    const dialog = screen.getByTestId("delete-modal");
    expect(dialog).toHaveClass("dialog", "dialog--lg");
    expect(dialog).toHaveAttribute("open");
    const title = screen.getByRole("heading", { name: "Delete project" });
    const description = screen.getByText("This action cannot be undone.");
    expect(dialog.getAttribute("aria-labelledby")).toBe(title.id);
    expect(dialog.getAttribute("aria-describedby")).toBe(description.id);
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  test("omits aria-describedby when no description is given", () => {
    render(
      <Modal open onClose={() => {}} title="Simple">
        <p>Content</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
    expect(screen.getByRole("dialog")).toHaveClass("dialog--md");
  });

  test("close button invokes onClose", () => {
    const onClose = jest.fn();
    render(
      <Modal open onClose={onClose} title="Close me">
        <p>Content</p>
      </Modal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("supports a custom close label", () => {
    render(
      <Modal open onClose={() => {}} title="Custom" closeLabel="Dismiss panel">
        <p>Content</p>
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "Dismiss panel" })).toBeInTheDocument();
  });

  test("clicking the backdrop closes the dialog but clicking the card does not", () => {
    const onClose = jest.fn();
    render(
      <Modal open onClose={onClose} title="Backdrop">
        <p>Inside card</p>
      </Modal>,
    );
    fireEvent.click(screen.getByText("Inside card"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("pressing Escape (cancel event) calls onClose and prevents default", () => {
    const onClose = jest.fn();
    render(
      <Modal open onClose={onClose} title="Esc">
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    const event = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("closes the native dialog when open flips back to false", () => {
    const { rerender } = render(
      <Modal open onClose={() => {}} title="Toggle">
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.open).toBe(true);

    rerender(
      <Modal open={false} onClose={() => {}} title="Toggle">
        <p>Content</p>
      </Modal>,
    );
    expect(dialog.open).toBe(false);
  });
});
