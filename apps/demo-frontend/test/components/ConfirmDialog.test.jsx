import { describe, expect, test, jest } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog } from "../../src/components/ui/ConfirmDialog";

describe("ConfirmDialog", () => {
  test("renders title, description, children and actions", () => {
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        title="Revoke API key"
        description="Clients using this key will stop working."
        confirmLabel="Revoke key"
      >
        <p>Key: bb_pub_123</p>
      </ConfirmDialog>,
    );

    expect(screen.getByTestId("confirm-dialog")).toHaveAttribute("open");
    expect(screen.getByRole("heading", { name: "Revoke API key" })).toBeInTheDocument();
    expect(screen.getByText("Clients using this key will stop working.")).toBeInTheDocument();
    expect(screen.getByText("Key: bb_pub_123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke key" })).toHaveClass("btn--danger");
  });

  test("calls onConfirm and onClose from the buttons", () => {
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={onConfirm}
        title="Confirm"
        confirmLabel="Yes, delete"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("uses primary tone class when tone is not danger", () => {
    render(<ConfirmDialog open onClose={() => {}} onConfirm={() => {}} title="Publish" tone="primary" />);
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveClass("btn--primary");
  });

  test("disables actions and shows progress while busy", () => {
    const onClose = jest.fn();
    render(<ConfirmDialog open onClose={onClose} onConfirm={() => {}} title="Confirm" busy />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    const working = screen.getByRole("button", { name: "Working…" });
    expect(working).toBeDisabled();
    fireEvent.click(working);
    expect(onClose).not.toHaveBeenCalled();
  });

  test("renders an error alert when error is provided", () => {
    render(
      <ConfirmDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        title="Confirm"
        error="Request failed (FORBIDDEN)"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Request failed (FORBIDDEN)");
  });
});
