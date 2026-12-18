import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { FieldTypeList, TypeBadge } from "../../src/components/ui/TypeBadge";

describe("TypeBadge", () => {
  test("renders the type name with a matching modifier class and data attribute", () => {
    const { rerender } = render(<TypeBadge type="string" />);
    const badge = screen.getByText("string");
    expect(badge).toHaveClass("type-badge", "type-badge--string");
    expect(badge).toHaveAttribute("data-type", "string");

    rerender(<TypeBadge type="boolean" />);
    expect(screen.getByText("boolean")).toHaveClass("type-badge--boolean");
  });

  test("supports all field types", () => {
    for (const type of ["string", "number", "boolean", "object", "array", "null"]) {
      const { unmount } = render(<TypeBadge type={type} />);
      expect(screen.getByText(type)).toHaveClass(`type-badge--${type}`);
      unmount();
    }
  });
});

describe("FieldTypeList", () => {
  test("shows the empty label when there are no fields", () => {
    render(<FieldTypeList fields={[]} />);
    expect(screen.getByText("No fields in this object.")).toBeInTheDocument();
    render(<FieldTypeList fields={null} emptyLabel="Nothing here" />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  test("renders each field key, type badge and preview", () => {
    render(
      <FieldTypeList
        fields={[
          { key: "name", type: "string", preview: '"Alex"' },
          { key: "age", type: "number", preview: "25" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Detected field types" });
    expect(list).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("name")).toHaveClass("field-types__key");
    expect(screen.getByText('"Alex"')).toHaveAttribute("title", '"Alex"');
    expect(screen.getByText("number")).toHaveClass("type-badge--number");
  });
});
