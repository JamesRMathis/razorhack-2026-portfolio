/* Catalog filters — no dependencies. */
(function () {
  "use strict";

  const cards = Array.from(document.querySelectorAll(".card"));
  if (!cards.length) return;

  const modeSelect = document.getElementById("mode-filter");
  const diffSelect = document.getElementById("difficulty-filter");
  const nameInput = document.getElementById("name-filter");
  const quests = Array.from(document.querySelectorAll(".quest"));

  function apply() {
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
  }

  for (const control of [modeSelect, diffSelect, nameInput]) {
    if (control) control.addEventListener("input", apply);
  }
  apply();
})();
