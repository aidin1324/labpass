// Never reserve a stale interval while the user edits the availability filter.
const filters = document.querySelector(".filters:not([method])");
if (filters) {
  filters.addEventListener("input", () => {
    for (const btn of document.querySelectorAll("form[action='/do/book'] button")) {
      btn.disabled = true;
      btn.textContent = "Recheck first";
    }
  });
}
