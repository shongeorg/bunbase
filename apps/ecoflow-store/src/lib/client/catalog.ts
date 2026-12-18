type SortMode = "popular" | "price-asc" | "price-desc" | "rating" | "new";

function initCatalog() {
  const grid = document.getElementById("catalog-grid");
  if (!grid) return;
  const gridRoot = grid;

  const items = Array.from(grid.querySelectorAll<HTMLElement>("[data-catalog-item]"));
  const search = document.getElementById("catalog-search") as HTMLInputElement | null;
  const sort = document.getElementById("catalog-sort") as HTMLSelectElement | null;
  const count = document.getElementById("catalog-count");
  const empty = document.getElementById("catalog-empty");
  const emptyReset = document.querySelector<HTMLButtonElement>("[data-catalog-reset]");
  const filterButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-catalog-filter]"),
  );

  let activeCategory = "all";
  let query = "";
  let sortMode: SortMode = "popular";

  const validCategories = new Set(
    filterButtons.map((button) => button.dataset.catalogFilter ?? "all"),
  );
  const initialCategory = new URLSearchParams(window.location.search).get("category");
  if (initialCategory && validCategories.has(initialCategory)) {
    activeCategory = initialCategory;
  } else if (initialCategory) {
    activeCategory = "all";
  }

  function updateFilterButtons() {
    filterButtons.forEach((button) => {
      const isActive = (button.dataset.catalogFilter ?? "all") === activeCategory;
      button.setAttribute("aria-pressed", String(isActive));
    });
  }

  function sortItems(visible: HTMLElement[]) {
    const num = (el: HTMLElement, key: string) => Number(el.dataset[key]) || 0;
    const str = (el: HTMLElement, key: string) => el.dataset[key] ?? "";
    const compare: Record<SortMode, (a: HTMLElement, b: HTMLElement) => number> = {
      popular: (a, b) =>
        num(b, "featured") - num(a, "featured") ||
        num(b, "rating") - num(a, "rating") ||
        str(a, "name").localeCompare(str(b, "name"), "uk"),
      "price-asc": (a, b) => num(a, "price") - num(b, "price"),
      "price-desc": (a, b) => num(b, "price") - num(a, "price"),
      rating: (a, b) => num(b, "rating") - num(a, "rating") || num(a, "price") - num(b, "price"),
      new: (a, b) => str(b, "created").localeCompare(str(a, "created")),
    };
    visible.sort(compare[sortMode]);
    for (const item of visible) gridRoot.appendChild(item);
  }

  function apply() {
    const needle = query.trim().toLowerCase();
    const visible: HTMLElement[] = [];
    for (const item of items) {
      const category = item.dataset.category ?? "";
      const haystack = `${item.dataset.name ?? ""} ${item.dataset.sku ?? ""}`;
      const matchesCategory = activeCategory === "all" || category === activeCategory;
      const matchesQuery = needle.length === 0 || haystack.includes(needle);
      const show = matchesCategory && matchesQuery;
      item.hidden = !show;
      if (show) visible.push(item);
    }
    sortItems(visible);
    if (count) count.textContent = `Знайдено товарів: ${visible.length}`;
    if (empty) empty.hidden = visible.length > 0;
    const params = new URLSearchParams(window.location.search);
    if (activeCategory === "all") params.delete("category");
    else params.set("category", activeCategory);
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
  }

  updateFilterButtons();
  if (sort) sortMode = (sort.value as SortMode) || "popular";
  apply();

  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      activeCategory = button.dataset.catalogFilter ?? "all";
      updateFilterButtons();
      apply();
    });
  });

  search?.addEventListener("input", () => {
    query = search.value;
    apply();
  });

  sort?.addEventListener("change", () => {
    sortMode = (sort.value as SortMode) || "popular";
    apply();
  });

  emptyReset?.addEventListener("click", () => {
    activeCategory = "all";
    query = "";
    sortMode = "popular";
    if (search) search.value = "";
    if (sort) sort.value = "popular";
    updateFilterButtons();
    apply();
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initCatalog);
  else initCatalog();
}
