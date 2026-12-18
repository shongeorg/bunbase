export function TypeBadge({ type }) {
  return (
    <span className={`type-badge type-badge--${type}`} data-type={type}>
      {type}
    </span>
  );
}

export function FieldTypeList({ fields, emptyLabel = "No fields in this object." }) {
  if (!fields || fields.length === 0) {
    return <p className="field-types__empty">{emptyLabel}</p>;
  }
  return (
    <ul className="field-types" aria-label="Detected field types">
      {fields.map((field) => (
        <li key={field.key} className="field-types__item">
          <span className="field-types__key">{field.key}</span>
          <TypeBadge type={field.type} />
          <span className="field-types__preview" title={field.preview}>
            {field.preview}
          </span>
        </li>
      ))}
    </ul>
  );
}
