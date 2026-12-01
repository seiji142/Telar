// Reveals the scroll case panel when the end of the list enters the scroller's
// viewport. The page has no overflow at rest, so the defect cannot be measured
// without the interaction.
const list = document.getElementById("list");
const sentinel = document.getElementById("sentinel");
const panel = document.querySelector(".late");

if (list && sentinel && panel && "IntersectionObserver" in window) {
  new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) panel.classList.add("visible");
      }
    },
    { root: list, threshold: 0.5 }
  ).observe(sentinel);
}
