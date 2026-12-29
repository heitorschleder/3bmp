// Seletor de tela do app: lista as telas e janelas e devolve a escolhida.
let chosen = null;
const share = document.getElementById("share");

function card(source) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "source";
  button.setAttribute("aria-pressed", "false");
  button.title = source.name;
  if (source.thumbnail) {
    const img = document.createElement("img");
    img.className = "thumb";
    img.alt = "";
    img.src = source.thumbnail;
    button.append(img);
  } else {
    const empty = document.createElement("div");
    empty.className = "thumb empty";
    empty.textContent = "Minimizada";
    button.append(empty);
  }
  const name = document.createElement("div");
  name.className = "name";
  if (source.icon) {
    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = source.icon;
    name.append(icon);
  }
  const label = document.createElement("span");
  label.textContent = source.name;
  name.append(label);
  button.append(name);
  button.addEventListener("click", () => select(source.id, button));
  button.addEventListener("dblclick", () => void window.picker.choose(source.id));
  return button;
}

function select(id, button) {
  chosen = id;
  for (const b of document.querySelectorAll("button.source")) b.setAttribute("aria-pressed", String(b === button));
  share.disabled = false;
}

document.getElementById("cancel").addEventListener("click", () => void window.picker.choose(null));
share.addEventListener("click", () => chosen && void window.picker.choose(chosen));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") void window.picker.choose(null);
});

window.picker.sources().then((data) => {
  if (!data) return;
  const screens = data.sources.filter((s) => s.screen);
  const windows = data.sources.filter((s) => !s.screen);
  screens.forEach((s, i) => {
    if (screens.length > 1) s.name = `Tela ${i + 1}`;
    document.getElementById("screens").append(card(s));
  });
  for (const s of windows) document.getElementById("windows").append(card(s));
  document.getElementById("audio").textContent = data.audio
    ? "Vai junto o som do computador inteiro."
    : "";
  document.querySelector("button.source")?.focus();
});
