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

// A control that only exists at runtime: the mapper scans the source and never
// sees it, so it can only be found by the census. Clicking it leaves the route,
// which is the case C6 describes.
const nav = document.createElement("button");
nav.type = "button";
nav.id = "runtime-nav";
nav.dataset.testid = "runtime-nav";
nav.textContent = "Ir a la otra página";
nav.addEventListener("click", () => {
  // Static fixture, not an app route: the point is to leave the current path.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/otra.html");
});
document.querySelector("main")?.appendChild(nav);

// A toggle the census can click twice: native behaviour puts the value back.
// No id or data-testid: the mapper reads the source and would turn it into a
// `fill` step. Only the runtime census can see it.
const accept = document.createElement("label");
accept.innerHTML = '<input type="checkbox" class="accept" /> Acepto los términos';
document.querySelector("main")?.appendChild(accept);

// A probe that fails without changing geometry: a 404 and a console error belong
// to the probe that caused them, not to the whole flow.
const noisy = document.createElement("button");
noisy.type = "button";
noisy.id = "noisy";
noisy.dataset.testid = "noisy";
noisy.textContent = "Consultar datos";
noisy.addEventListener("click", () => {
  console.error("[fixture] consulta fallida");
  void fetch("/no-existe.json").catch(() => undefined);
});
document.querySelector("main")?.appendChild(noisy);


