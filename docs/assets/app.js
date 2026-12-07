/* Site behaviour with no dependencies and no build step. */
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

  /* ---------- solved-flag memory ---------- */
  const STORAGE_KEY = "razorhack.solved.v1";
  const solved = new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) JSON.parse(raw).forEach((slug) => solved.add(slug));
  } catch (error) { /* storage unavailable */ }

  const persistSolved = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(solved)));
    } catch (error) { /* storage unavailable */ }
  };

  const normalizeFlag = (value) =>
    String(value || "").trim().toLowerCase().replace(/\s+/g, "");

  const answersCache = new Map();
  const loadAnswers = (url) => {
    if (!answersCache.has(url)) {
      answersCache.set(url, fetch(url, { cache: "no-cache" })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null));
    }
    return answersCache.get(url);
  };

  /* ---------- small modal confirm ---------- */
  const confirmOpen = (message, confirmLabel) =>
    new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "gate-dialog";

      const body = document.createElement("div");
      body.className = "gate-body";

      const title = document.createElement("p");
      title.className = "gate-title";
      title.textContent = "Open the solution?";

      const messageEl = document.createElement("p");
      messageEl.className = "gate-message";
      messageEl.textContent = message;

      const actions = document.createElement("div");
      actions.className = "gate-actions";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "button ghost";
      cancel.textContent = "Keep trying";

      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.className = "button";
      confirm.textContent = confirmLabel || "Open walkthrough";

      actions.appendChild(cancel);
      actions.appendChild(confirm);
      body.appendChild(title);
      body.appendChild(messageEl);
      body.appendChild(actions);
      dialog.appendChild(body);

      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        try { dialog.close(); } catch (error) { /* ignore */ }
        dialog.remove();
        resolve(value);
      };

      cancel.addEventListener("click", () => finish(false));
      confirm.addEventListener("click", () => finish(true));
      dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); });
      dialog.addEventListener("click", (event) => { if (event.target === dialog) finish(false); });

      document.body.appendChild(dialog);
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        finish(window.confirm(message));
      }
    });

  /* ---------- gated walkthrough cards ---------- */
  const gates = Array.from(document.querySelectorAll("details.walkthrough-gate"));
  const markGateSolved = (slug) => {
    for (const gate of gates) {
      if (gate.dataset.slug === slug) gate.classList.add("is-unlocked");
    }
  };
  for (const slug of solved) markGateSolved(slug);

  for (const gate of gates) {
    const slug = gate.dataset.slug;
    const summary = gate.querySelector("summary");
    if (!summary) continue;
    summary.addEventListener("click", (event) => {
      if (gate.open) return; // closing is always allowed
      if (solved.has(slug) || gate.dataset.revealed === "1") return; // unlocked, open normally
      event.preventDefault();
      confirmOpen(
        "You haven't submitted the correct flag for this challenge yet. " +
        "Opening the Solution Walkthrough will reveal the answer. Continue?",
        "Reveal walkthrough"
      ).then((confirmed) => {
        if (confirmed) {
          gate.dataset.revealed = "1";
          gate.open = true;
        }
      });
    });
  }

  /* ---------- flag submission ---------- */
  for (const form of Array.from(document.querySelectorAll("form.flag-form"))) {
    const slug = form.dataset.slug;
    const answerUrl = form.dataset.answerUrl;
    const input = form.querySelector('input[name="flag"]');
    const status = form.parentElement.querySelector(".flag-status");

    const setStatus = (text, state) => {
      if (!status) return;
      status.className = "flag-status" + (state ? " " + state : "");
      status.textContent = text;
    };

    if (solved.has(slug)) {
      setStatus("Flag already accepted. The Solution Walkthrough is unlocked.", "good");
      markGateSolved(slug);
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const given = normalizeFlag(input ? input.value : "");
      if (!given) {
        setStatus("Enter a flag first.", "bad");
        return;
      }
      setStatus("Checking…", "");
      loadAnswers(answerUrl).then((answers) => {
        if (!answers) {
          setStatus("Could not check the flag right now. Try reloading the page.", "bad");
          return;
        }
        const expected = answers[slug] ? normalizeFlag(answers[slug]) : "";
        const candidates = [given];
        if (given.indexOf("flag{") !== 0) candidates.push("flag{" + given + "}");
        if (expected && candidates.indexOf(expected) !== -1) {
          solved.add(slug);
          persistSolved();
          markGateSolved(slug);
          setStatus("Correct flag. The Solution Walkthrough is unlocked.", "good");
        } else {
          setStatus("That flag doesn't match. Keep trying, or open the walkthrough for the solution.", "bad");
        }
      });
    });
  }

  /* ---------- share photo lightbox ---------- */
  const shots = Array.from(document.querySelectorAll("[data-lightbox]"));
  if (shots.length) {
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
  }
})();

