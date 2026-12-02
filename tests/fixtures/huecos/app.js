// Both controls are created at runtime so the mapper never sees them: only the
// census can find them, which is what makes them probes instead of declared
// steps.
const slot = document.getElementById("slot");
const status = document.getElementById("status");

// 1) A toggle. Native behaviour toggles on click, so a second click restores it
// and the runtime keeps the probe.
const label = document.createElement("label");
label.innerHTML = '<input type="checkbox" class="accept" /> Acepto los términos';
slot.appendChild(label);

// 2) A control that fails without changing geometry: a console error and a 4xx
// from the app's own origin belong to the probe that caused them.
const noisy = document.createElement("button");
noisy.type = "button";
noisy.id = "noisy";
noisy.textContent = "Consultar datos";
noisy.addEventListener("click", () => {
  console.error("[huecos] consulta fallida");
  void fetch("/no-existe.json").then(() => {
    if (status) status.textContent = "consulta terminada";
  });
});
slot.appendChild(noisy);
