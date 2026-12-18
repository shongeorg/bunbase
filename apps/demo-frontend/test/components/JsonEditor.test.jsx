import { describe, expect, test, jest } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { JsonEditor } from "../../src/components/ui/JsonEditor";

function EditableEditor({ initial = "", ...props }) {
  const [value, setValue] = useState(initial);
  return <JsonEditor label="Document JSON" value={value} onChange={setValue} {...props} />;
}

describe("JsonEditor", () => {
  test("renders label, textarea and empty-object hint for empty input", () => {
    render(<JsonEditor label="Body" value="" onChange={() => {}} />);
    const textarea = screen.getByLabelText("Body");
    expect(textarea).toHaveValue("");
    expect(screen.getByText("Empty object {} will be used.")).toBeInTheDocument();
    expect(screen.getByText("No fields yet — add a key to see its type.")).toBeInTheDocument();
    expect(textarea).not.toHaveAttribute("aria-invalid");
  });

  test("shows detected field types for a valid JSON object", () => {
    const value = JSON.stringify({ name: "Alex", age: 25, active: true, tags: ["a"], meta: { x: 1 }, nil: null });
    render(<JsonEditor label="Data" value={value} onChange={() => {}} />);

    expect(screen.getByText("Valid JSON object.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Detected field types" });
    expect(list).toBeInTheDocument();
    expect(screen.getByText("name")).toBeInTheDocument();
    expect(screen.getByText("string")).toBeInTheDocument();
    expect(screen.getByText("number")).toBeInTheDocument();
    expect(screen.getByText("boolean")).toBeInTheDocument();
    expect(screen.getByText("array")).toBeInTheDocument();
    expect(screen.getAllByText("object").length).toBeGreaterThanOrEqual(1);
    expect(document.querySelector(".type-badge--null")).toHaveTextContent("null");
  });

  test("reports invalid JSON with an alert, invalid styling and no type list", () => {
    render(<JsonEditor label="Document JSON" value="{ nope" onChange={() => {}} />);
    const textarea = screen.getByLabelText("Document JSON");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Document JSON is not valid JSON:");
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveClass("textarea--invalid");
    expect(screen.queryByRole("list", { name: "Detected field types" })).not.toBeInTheDocument();
    expect(textarea.getAttribute("aria-describedby")).toBe(alert.id);
  });

  test("rejects non-object JSON values", () => {
    render(<JsonEditor label="Body" value="[1, 2]" onChange={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Body must be a JSON object ({ ... }).");
  });

  test("calls onChange with raw textarea text and updates validation while typing", () => {
    const onChange = jest.fn();
    render(<JsonEditor label="Data" value="" onChange={onChange} />);
    const textarea = screen.getByLabelText("Data");
    fireEvent.change(textarea, { target: { value: '{"ok": true}' } });
    expect(onChange).toHaveBeenCalledWith('{"ok": true}');
  });

  test("validates live in a controlled wrapper", () => {
    render(<EditableEditor initial="" />);
    const textarea = screen.getByLabelText("Document JSON");

    fireEvent.change(textarea, { target: { value: '{"count": 3}' } });
    expect(screen.getByText("Valid JSON object.")).toBeInTheDocument();
    expect(screen.getByText("count")).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: "{broken" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Document JSON is not valid JSON:");
  });

  test("uses a custom hint and hides the hint when an error replaces it", () => {
    render(<JsonEditor label="Data" value="" onChange={() => {}} hint="Paste an object here." />);
    expect(screen.getByText("Paste an object here.")).toBeInTheDocument();

    render(<JsonEditor label="Bad" value="nope" onChange={() => {}} hint="Hidden hint" />);
    expect(screen.queryByText("Hidden hint")).not.toBeInTheDocument();
  });

  test("can hide detected types and honours disabled and custom id", () => {
    const { rerender } = render(
      <JsonEditor label="Data" id="doc-json" value='{"a": 1}' onChange={() => {}} showTypes={false} />,
    );
    const textarea = screen.getByLabelText("Data");
    expect(textarea).toHaveAttribute("id", "doc-json");
    expect(screen.queryByText("Detected types")).not.toBeInTheDocument();

    rerender(<JsonEditor label="Data" id="doc-json" value='{"a": 1}' onChange={() => {}} disabled />);
    expect(screen.getByLabelText("Data")).toBeDisabled();
  });
});
