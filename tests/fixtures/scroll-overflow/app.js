// The panel is revealed only when the end of the list enters the scroller's
// viewport, which is what makes the defect interaction-dependent: at rest the
// page has no overflow at all.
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
