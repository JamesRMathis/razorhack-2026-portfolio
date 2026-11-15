/* Site behaviour — no dependencies, no build step. */
(function () {
  "use strict";

  /* ---------- catalog filters ---------- */
  const cards = Array.from(document.querySelectorAll(".card"));
  if (cards.length) {
    const modeSelect = document.getElementById("mode-filter");
    const diffSelect = document.getElementById("difficulty-filter");
    const nameInput = document.getElementById("name-filter");
    const quests = Array.from(document.querySelectorAll(".quest"));

    const apply = () => {
      const mode = modeSelect ? modeSelect.value : "all";
      const difficulty = diffSelect ? diffSelect.value : "all";
      const needle = nameInput ? nameInput.value.trim().toLowerCase() : "";

      for (const card of cards) {
        const matchesMode = mode === "all" || card.dataset.mode === mode;
        const matchesDifficulty = difficulty === "all" || card.dataset.difficulty === difficulty;
        const matchesName = !needle || card.dataset.name.includes(needle);
        card.hidden = !(matchesMode && matchesDifficulty && matchesName);
      }

      for (const quest of quests) {
        const visible = Array.from(quest.querySelectorAll(".card")).some((card) => !card.hidden);
        quest.hidden = !visible;
      }
    };

    for (const control of [modeSelect, diffSelect, nameInput]) {
      if (control) control.addEventListener("input", apply);
    }
    apply();
  }

  /* ---------- share photo lightbox ---------- */
  const shots = Array.from(document.querySelectorAll("[data-lightbox]"));
  if (!shots.length) return;

  const dialog = document.createElement("dialog");
  dialog.className = "lightbox";
  dialog.innerHTML =
    '<figure><img alt=""><figcaption></figcaption></figure>' +
    '<button type="button" class="lightbox-close" aria-label="Close">&times;</button>';
  document.body.appendChild(dialog);

  const image = dialog.querySelector("img");
  const caption = dialog.querySelector("figcaption");

  const open = (link) => {
    const thumb = link.querySelector("img");
    image.src = link.getAttribute("href");
    image.alt = thumb ? thumb.alt : "";
    caption.textContent = link.dataset.caption || "";
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      window.open(link.getAttribute("href"), "_blank", "noopener");
    }
  };

  for (const link of shots) {
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      open(link);
    });
  }

  /* Clicking the backdrop (the dialog itself, not its contents) closes it. */
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelector(".lightbox-close").addEventListener("click", () => dialog.close());
})();

