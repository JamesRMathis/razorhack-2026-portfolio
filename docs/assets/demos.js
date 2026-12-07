/*
 * In-browser solvers for the RazorHack 2026 showcase.
 *
 * Every demo downloads the real artifact from docs/dl/<slug>/ and runs the actual
 * attack in this page, printing each intermediate value as it goes. There is no
 * backend, nothing is uploaded, and no stored answer is consulted: the flag shown
 * at the end is derived from the computation the page just performed.
 *
 * The compute functions (`solve*`) are pure: text in, structured result out. The
 * same code the browser renders can therefore be exercised from node.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ *
   * Shared UI helpers. The walkthrough renders itself, step by step.
   * There is no flag input: these demos explain a solve, they do not grade it.
   * ------------------------------------------------------------------ */

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function para(parent, text, className) {
    const node = element("p", className || null, text);
    parent.appendChild(node);
    return node;
  }

  function note(parent, text) {
    return para(parent, text, "demo-note");
  }

  function codeBlock(parent, text, className) {
    const node = element("pre", className || "artifact", text);
    parent.appendChild(node);
    return node;
  }

  /* A row of labelled figures, e.g. "samples 16384". */
  function stats(parent, items) {
    const row = element("ul", "demo-stats");
    for (const item of items) {
      const cell = element("li");
      cell.appendChild(element("span", "demo-stat-value", String(item.value)));
      cell.appendChild(element("span", "demo-stat-label", item.label));
      row.appendChild(cell);
    }
    parent.appendChild(row);
    return row;
  }

  /* A colour-coded callout used to emphasise a key insight. */
  function callout(parent, tone, text) {
    const node = element("p", "demo-callout" + (tone ? " " + tone : ""), text);
    parent.appendChild(node);
    return node;
  }

  /* A legend explaining the colours used by a cell grid. */
  function legend(parent, entries) {
    const row = element("ul", "demo-legend");
    for (const entry of entries) {
      const item = element("li");
      item.appendChild(element("span", "cell " + entry.cls, " "));
      item.appendChild(element("span", "demo-legend-label", entry.label));
      row.appendChild(item);
    }
    parent.appendChild(row);
    return row;
  }

  /* A grid of small monospace cells for bits, symbols, and coefficients. */
  function cellGrid(parent, cells) {
    const grid = element("div", "cell-grid");
    for (const spec of cells) {
      const cell = element("span", "cell" + (spec.cls ? " " + spec.cls : ""), spec.text);
      if (spec.title) cell.setAttribute("title", spec.title);
      grid.appendChild(cell);
    }
    parent.appendChild(grid);
    return grid;
  }

  function table(parent, headers, rows, highlight) {
    const tableEl = element("table", "demo-table");
    const head = element("tr");
    for (const header of headers) head.appendChild(element("th", null, header));
    tableEl.appendChild(head);
    rows.forEach(function (row, index) {
      const tr = element("tr", index === highlight ? "is-highlight" : null);
      for (const cellValue of row) tr.appendChild(element("td", null, String(cellValue)));
      tableEl.appendChild(tr);
    });
    parent.appendChild(tableEl);
    return tableEl;
  }

  function makeStatus(root) {
    const status = element("p", "demo-status", "");
    status.setAttribute("role", "status");
    root.appendChild(status);
    return status;
  }

  function say(status, state, text) {
    status.className = "demo-status" + (state ? " " + state : "");
    status.textContent = text;
  }

  /* Ask MathJax to typeset any LaTeX the demo just produced. */
  function typesetMath(node) {
    if (typeof window === "undefined" || !window.MathJax || !window.MathJax.typesetPromise) {
      return;
    }
    try {
      window.MathJax.typesetPromise([node]).catch(function () { /* ignore */ });
    } catch (error) { /* ignore */ }
  }

  function loadArtifact(url) {
    return fetch(url, { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
      return response.text();
    });
  }

  /* The ordered list of walkthrough steps. Each step becomes a numbered card. */
  function stepList(root) {
    const section = element("section", "demo-work");
    const list = element("ol", "demo-steps");
    section.appendChild(list);
    root.appendChild(section);
    return list;
  }

  function step(list, title) {
    const item = element("li", "demo-step");
    item.appendChild(element("h4", null, title));
    list.appendChild(item);
    return item;
  }

  /* The conclusion: the value the walkthrough recovered, shown large and clear. */
  function result(root, flag, status, doneText) {
    const card = element("div", "demo-result");
    const label = element("p", "demo-result-label", "Recovered flag: ");
    label.appendChild(element("code", "demo-result-flag", flag));
    card.appendChild(label);
    if (doneText) card.appendChild(element("p", "demo-result-note", doneText));
    root.appendChild(card);
    say(status, "", "");
    typesetMath(root);
  }

  /* ------------------------------------------------------------------ *
   * Flag extraction / formatting
   * ------------------------------------------------------------------ */

  const FLAG_RE = /flag\{[^}]*\}/i;

  function flagFromPayload(payload) {
    const match = payload.match(FLAG_RE);
    if (match) return match[0];
    const inner = payload.replace(/\s+/g, " ").trim();
    return inner ? "flag{" + inner + "}" : "";
  }

  function shortHex(value, keep) {
    const digits = value.toString(16);
    const limit = keep || 16;
    return digits.length <= limit * 2
      ? "0x" + digits
      : "0x" + digits.slice(0, limit) + "…" + digits.slice(-6);
  }

  /* ------------------------------------------------------------------ *
   * FFT (iterative radix-2) and CSV parsing
   * ------------------------------------------------------------------ */

  function fftMagnitudes(samples) {
    const n = samples.length;
    const re = Float64Array.from(samples);
    const im = new Float64Array(n);

    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
        tmp = im[i]; im[i] = im[j]; im[j] = tmp;
      }
    }

    for (let length = 2; length <= n; length <<= 1) {
      const angle = (-2 * Math.PI) / length;
      const half = length >> 1;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      for (let start = 0; start < n; start += length) {
        let curR = 1;
        let curI = 0;
        for (let k = 0; k < half; k++) {
          const a = start + k;
          const b = a + half;
          const xr = re[b] * curR - im[b] * curI;
          const xi = re[b] * curI + im[b] * curR;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
          const nextR = curR * wr - curI * wi;
          curI = curR * wi + curI * wr;
          curR = nextR;
        }
      }
    }

    const out = new Float64Array(n >> 1);
    for (let i = 0; i < out.length; i++) out[i] = Math.hypot(re[i], im[i]);
    return out;
  }

  function parseCsv(text) {
    const rows = text.trim().split(/\r?\n/);
    const samples = [];
    let firstTime = null;
    let lastTime = null;
    for (const row of rows) {
      if (!row) continue;
      const parts = row.split(",");
      const time = Number(parts[0]);
      const value = Number(parts[1]);
      if (!Number.isFinite(time) || !Number.isFinite(value)) continue;
      if (firstTime === null) firstTime = time;
      lastTime = time;
      samples.push(value);
    }
    const spacing = samples.length > 1 ? (lastTime - firstTime) / (samples.length - 1) : 1;
    return { samples: samples, sampleRate: 1 / spacing, firstTime: firstTime, lastTime: lastTime };
  }

  /* ------------------------------------------------------------------ *
   * BigInt helpers for RSA / Wiener
   * ------------------------------------------------------------------ */

  function modPow(base, exponent, modulus) {
    let result = 1n;
    base %= modulus;
    while (exponent > 0n) {
      if (exponent & 1n) result = (result * base) % modulus;
      base = (base * base) % modulus;
      exponent >>= 1n;
    }
    return result;
  }

  function integerSqrt(value) {
    if (value < 2n) return value;
    let x = 1n << BigInt(Math.ceil(value.toString(2).length / 2) + 1);
    for (let i = 0; i < 200; i++) {
      const next = (x + value / x) >> 1n;
      if (next >= x) break;
      x = next;
    }
    while (x * x > value) x -= 1n;
    while ((x + 1n) * (x + 1n) <= value) x += 1n;
    return x;
  }

  function continuedFractions(numerator, denominator) {
    const terms = [];
    let a = numerator;
    let b = denominator;
    while (b !== 0n) {
      terms.push(a / b);
      const next = a % b;
      a = b;
      b = next;
    }
    return terms;
  }

  function convergents(terms) {
    const out = [];
    let h2 = 0n, h1 = 1n, k2 = 1n, k1 = 0n;
    for (const term of terms) {
      const h = term * h1 + h2;
      const k = term * k1 + k2;
      out.push({ k: h, d: k });
      h2 = h1; h1 = h;
      k2 = k1; k1 = k;
    }
    return out;
  }

  function bigIntToText(value) {
    let hex = value.toString(16);
    if (hex.length % 2) hex = "0" + hex;
    const bytes = [];
    for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    return new TextDecoder().decode(new Uint8Array(bytes));
  }

  /* ------------------------------------------------------------------ *
   * GF(257) helpers for the Reed-Solomon demo
   * ------------------------------------------------------------------ */

  const FIELD = 257;

  function modInverse(value) {
    let oldR = ((value % FIELD) + FIELD) % FIELD;
    let r = FIELD;
    let oldS = 1;
    let s = 0;
    while (r !== 0) {
      const q = Math.floor(oldR / r);
      [oldR, r] = [r, oldR - q * r];
      [oldS, s] = [s, oldS - q * s];
    }
    return ((oldS % FIELD) + FIELD) % FIELD;
  }

  function interpolationMatrix(points) {
    return points.map(function (point) {
      const row = [];
      let power = 1;
      for (let i = 0; i < points.length; i++) {
        row.push(power);
        power = (power * point.x) % FIELD;
      }
      row.push(point.y % FIELD);
      return row;
    });
  }

  function interpolate(points) {
    const count = points.length;
    const matrix = interpolationMatrix(points);

    for (let col = 0; col < count; col++) {
      let pivot = -1;
      for (let row = col; row < count; row++) {
        if (matrix[row][col] !== 0) { pivot = row; break; }
      }
      if (pivot === -1) return null;
      [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
      const inv = modInverse(matrix[col][col]);
      for (let k = col; k <= count; k++) matrix[col][k] = (matrix[col][k] * inv) % FIELD;
      for (let row = 0; row < count; row++) {
        if (row === col || matrix[row][col] === 0) continue;
        const factor = matrix[row][col];
        for (let k = col; k <= count; k++) {
          matrix[row][k] = (matrix[row][k] - factor * matrix[col][k] % FIELD + FIELD) % FIELD;
        }
      }
    }
    return matrix.map(function (row) { return row[count]; });
  }

  /* ------------------------------------------------------------------ *
   * Demo: Hamming(7,4) for Singularity Upset
   * ------------------------------------------------------------------ */

  function decodeHamming(codeword) {
    const bits = codeword.split("").map(Number);
    const s1 = bits[0] ^ bits[2] ^ bits[4] ^ bits[6];
    const s2 = bits[1] ^ bits[2] ^ bits[5] ^ bits[6];
    const s3 = bits[3] ^ bits[4] ^ bits[5] ^ bits[6];
    const table = {
      "1,1,1": -1, "0,1,1": 0, "1,0,1": 1, "0,0,1": 2,
      "1,1,0": 3, "0,1,0": 4, "1,0,0": 5, "0,0,0": 6
    };
    const key = [s1, s2, s3].join(",");
    const index = table[key];
    const fixed = bits.slice();
    const corrected = index !== undefined && index >= 0;
    if (corrected) fixed[index] ^= 1;
    return {
      bits: bits,
      syndrome: key,
      index: index,
      corrected: corrected,
      nibble: (fixed[2] << 3) | (fixed[4] << 2) | (fixed[5] << 1) | fixed[6]
    };
  }

  function solveHamming(text) {
    const words = text.split(/\r?\n/)
      .map(function (line) { return line.trim(); })
      .filter(function (line) { return /^[01]{7}$/.test(line); });
    if (!words.length) throw new Error("no 7-bit codewords found");

    const pairs = [];
    const bytes = [];
    let repaired = 0;
    for (let i = 0; i + 1 < words.length; i += 2) {
      const high = decodeHamming(words[i]);
      const low = decodeHamming(words[i + 1]);
      if (high.corrected) repaired++;
      if (low.corrected) repaired++;
      const byte = (high.nibble << 4) | low.nibble;
      bytes.push(byte);
      pairs.push({ high: high, low: low, byte: byte });
    }

    const message = new TextDecoder().decode(new Uint8Array(bytes));
    return {
      words: words,
      pairs: pairs,
      bytes: bytes,
      repaired: repaired,
      message: message,
      flag: flagFromPayload(message)
    };
  }

  function runHamming(root, config, status) {
    say(status, "", "Reading msg.txt…");
    loadArtifact(config.artifacts["msg.txt"]).then(function (text) {
      const solved = solveHamming(text);
      const steps = stepList(root);

      /* Step 1: the file and its self-describing header. */
      const read = step(steps, "Read the self-describing capture");
      const header = text.split(/\r?\n/).filter(function (line) {
        return line.trim() && !/^[01]{7}$/.test(line.trim());
      });
      if (header.length) codeBlock(read, header.join("\n"), "artifact");
      note(read, "The file advertises its own code: 7-bit words carrying 4 data bits " +
        "with odd parity, which is a Hamming(7,4) codeword. It holds " + solved.words.length +
        " words, which pack into " + solved.bytes.length + " bytes.");
      stats(read, [
        { value: solved.words.length, label: "codewords" },
        { value: solved.bytes.length, label: "bytes" },
        { value: solved.repaired, label: "bits repaired" }
      ]);

      /* Step 2: syndrome table and repair, one bit grid per word. */
      const fix = step(steps, "Locate and repair the flipped bits");
      para(fix, "Each word has three parity checks, s1, s2 and s3. Recomputing them " +
        "yields a syndrome: a nonzero value points straight at the corrupted bit, and " +
        "0 0 0 means the word was already clean. Every word in the file:");
      legend(fix, [
        { cls: "cell-data", label: "data bit" },
        { cls: "cell-parity", label: "parity bit" },
        { cls: "cell-flipped", label: "repaired bit" }
      ]);
      const DATA_POSITIONS = { 2: true, 4: true, 5: true, 6: true };
      solved.pairs.forEach(function (pair, pairIndex) {
        [pair.high, pair.low].forEach(function (word, which) {
          const row = element("div", "bit-row");
          row.appendChild(element("span", "bit-label",
            "b" + pairIndex + (which === 0 ? "·hi" : "·lo")));
          word.bits.forEach(function (bitValue, index) {
            let cls = DATA_POSITIONS[index] ? "cell-data" : "cell-parity";
            let shown = bitValue;
            if (word.corrected && index === word.index) {
              cls += " cell-flipped";
              shown = bitValue ^ 1;
            }
            row.appendChild(element("span", "cell " + cls, String(shown)));
          });
          const label = word.corrected
            ? "syndrome " + word.syndrome.replace(/,/g, "") + " → bit " + (word.index + 1)
            : "syndrome 000 → clean";
          row.appendChild(element("span",
            "bit-syn" + (word.corrected ? " is-fixed" : ""), label));
          fix.appendChild(row);
        });
      });

      /* Step 3: pack the nibbles into bytes. */
      const pack = step(steps, "Pack two nibbles into each byte");
      para(pack, "Two repaired words make one byte: the high nibble first, then the " +
        "low nibble. Reading the bytes back as ASCII reveals the message:");
      table(pack, ["byte", "high", "low", "hex", "ascii"],
        solved.pairs.map(function (pair, index) {
          const value = pair.byte;
          const glyph = value >= 32 && value < 127
            ? JSON.stringify(String.fromCharCode(value)) : "·";
          return [
            index + 1,
            pair.high.nibble.toString(2).padStart(4, "0"),
            pair.low.nibble.toString(2).padStart(4, "0"),
            "0x" + value.toString(16).padStart(2, "0"),
            glyph
          ];
        }));

      result(root, solved.flag, status,
        "Hamming(7,4) rebuilt every byte from the corrupted bits; the ASCII spells the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the walkthrough: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: GF(257) erasure decoding for Recalculating... Make a U-Turn
   * ------------------------------------------------------------------ */

  function solveReedSolomon(text) {
    const rows = text.split(/\r?\n/)
      .map(function (line) { return line.trim(); })
      .filter(function (line) { return line.length > 0; });

    const blocks = [];
    let erasures = 0;
    let message = "";

    for (const row of rows) {
      const cells = row.match(/\?\?\?|[0-9a-fA-F]{3}/g) || [];
      if (cells.length !== 12) throw new Error("unexpected codeword width: " + row);
      const points = [];
      for (let i = 0; i < cells.length; i++) {
        if (cells[i] === "???") { erasures++; continue; }
        points.push({ x: i + 1, y: parseInt(cells[i], 16) });
      }
      if (points.length < 8) throw new Error("too many erasures to decode a block");
      const coefficients = interpolate(points.slice(0, 8));
      if (!coefficients) throw new Error("singular system: wrong erasure set");
      blocks.push({ cells: cells, points: points.slice(0, 8), coefficients: coefficients });
      message += coefficients.map(function (value) {
        return String.fromCharCode(value);
      }).join("");
    }

    return {
      rows: rows,
      blocks: blocks,
      erasures: erasures,
      printable: message.replace(/\u0000/g, ""),
      flag: flagFromPayload(message)
    };
  }

  function runReedSolomon(root, config, status) {
    say(status, "", "Reading flight_plan.dat…");
    loadArtifact(config.artifacts["flight_plan.dat"]).then(function (text) {
      const solved = solveReedSolomon(text);
      const steps = stepList(root);
      const first = solved.blocks[0];

      /* Step 1: damaged codewords. */
      const read = step(steps, "Read the damaged codewords");
      para(read, "Every line is one 12-symbol codeword. Each symbol is a three-digit " +
        "hex field; a \"???\" marks an erasure, meaning damage that is flagged but whose value " +
        "is gone. The first two blocks:");
      legend(read, [
        { cls: "cell-data", label: "surviving symbol" },
        { cls: "cell-erased", label: "erased (???)" }
      ]);
      solved.rows.slice(0, 2).forEach(function (row, rowIndex) {
        const match = row.match(/\?\?\?|[0-9a-fA-F]{3}/g) || [];
        const line = element("div", "symbol-row");
        line.appendChild(element("span", "bit-label", "blk " + (rowIndex + 1)));
        match.forEach(function (cellValue) {
          line.appendChild(element("span",
            "cell cell-symbol" + (cellValue === "???" ? " cell-erased" : ""),
            cellValue === "???" ? "···" : cellValue));
        });
        read.appendChild(line);
      });
      stats(read, [
        { value: solved.blocks.length, label: "blocks" },
        { value: solved.erasures, label: "erasures" },
        { value: 257, label: "field prime" }
      ]);

      /* Step 2: the interpolation problem. */
      const frame = step(steps, "Frame one block as an interpolation problem");
      para(frame, "Positions 1–12 are evaluation points of a degree-7 polynomial over " +
        "GF(257), the smallest prime field that holds a byte. The eight surviving symbols " +
        "of block 1 give eight exact points:");
      table(frame, ["x", "y (dec)", "y (hex)"],
        first.points.map(function (point) {
          return [point.x, point.y, "0x" + point.y.toString(16).padStart(3, "0")];
        }));

      /* Step 3: coefficient recovery. */
      const coeff = step(steps, "Solve the Vandermonde system in GF(257)");
      para(coeff, "Eight points fix the eight coefficients exactly. Gaussian elimination " +
        "over the prime field recovers a0…a7, and each coefficient is one byte of " +
        "plaintext. Block 1:");
      cellGrid(coeff, first.coefficients.map(function (value) {
        const printable = value >= 32 && value < 127;
        return {
          cls: printable ? "cell-data" : "cell-parity",
          text: printable ? String.fromCharCode(value) : "·",
          title: "0x" + value.toString(16)
        };
      }));
      codeBlock(coeff, first.coefficients.map(function (value, index) {
        const glyph = value >= 32 && value < 127
          ? JSON.stringify(String.fromCharCode(value)) : "·";
        return "a" + index + " = " + String(value).padStart(3, " ") + "  → " + glyph;
      }).join("\n"), "artifact");

      /* Step 4: reassemble. */
      const assemble = step(steps, "Reassemble all " + solved.blocks.length + " blocks");
      para(assemble, "Repeating the interpolation for every row, then concatenating the " +
        "blocks in order, rebuilds the flight plan:");
      codeBlock(assemble, solved.printable, "artifact");

      result(root, solved.flag, status,
        "Each corrupted codeword was interpolated back to its eight original bytes.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the walkthrough: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: RSA with small d for Droning On
   * ------------------------------------------------------------------ */

  function wienerAttack(e, n) {
    const tried = [];
    for (const candidate of convergents(continuedFractions(e, n))) {
      const k = candidate.k;
      const d = candidate.d;
      if (k === 0n || d === 0n) { tried.push(null); continue; }
      if ((e * d - 1n) % k !== 0n) { tried.push(null); continue; }
      const phi = (e * d - 1n) / k;
      const s = n - phi + 1n;
      const discriminant = s * s - 4n * n;
      if (discriminant < 0n) { tried.push(null); continue; }
      const root = integerSqrt(discriminant);
      if (root * root !== discriminant) { tried.push(null); continue; }
      const p = (s + root) / 2n;
      const q = (s - root) / 2n;
      if (p * q !== n) { tried.push(null); continue; }
      tried.push({ k: k, d: d, p: p, q: q });
      return { k: k, d: d, p: p, q: q, tried: tried, index: tried.length - 1 };
    }
    return null;
  }

  function solveWiener(text) {
    const values = {};
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([enc])\s*=\s*(0x[0-9a-fA-F]+|\d+)/);
      if (match) values[match[1]] = BigInt(match[2]);
    }
    if (!values.e || !values.n || !values.c) throw new Error("missing e, n or c");

    const attack = wienerAttack(values.e, values.n);
    if (!attack) throw new Error("Wiener's attack did not converge");

    const terms = continuedFractions(values.e, values.n);
    const allConvergents = convergents(terms);
    const plaintext = bigIntToText(modPow(values.c, attack.d, values.n));

    return {
      e: values.e,
      n: values.n,
      c: values.c,
      terms: terms,
      convergents: allConvergents,
      totalConvergents: allConvergents.length,
      attack: attack,
      plaintext: plaintext,
      flag: flagFromPayload(plaintext)
    };
  }

  function runWiener(root, config, status) {
    say(status, "", "Reading encrypted.txt…");
    loadArtifact(config.artifacts["encrypted.txt"]).then(function (text) {
      const solved = solveWiener(text);
      const steps = stepList(root);

      /* Step 1: the giveaway: a huge public exponent. */
      const read = step(steps, "Read the public key and ciphertext");
      para(read, "RSA encrypts with the public exponent \\(e\\); normally \\(e\\) is tiny " +
        "(65537) and the private exponent \\(d\\) is enormous. Here the opposite holds: " +
        "\\(e\\) is huge, which is the tell-tale sign of a tiny \\(d\\):");
      stats(read, [
        { value: solved.e.toString(2).length, label: "bits in e" },
        { value: solved.n.toString(2).length, label: "bits in n" },
        { value: solved.attack.d.toString(2).length, label: "bits in d" }
      ]);
      codeBlock(read,
        "e = " + shortHex(solved.e, 8) + "\n" +
        "n = " + shortHex(solved.n, 8) + "\n" +
        "c = " + shortHex(solved.c, 8));

      /* Step 2: continued-fraction convergents. */
      const convStep = step(steps, "Expand e/n as a continued fraction");
      para(convStep, "Wiener's theorem: whenever d < n^0.25, the fraction k/d is one of " +
        "the convergents of e/n. Each convergent is a candidate (k, d). The winner is " +
        "highlighted:");
      const shownConvergents = solved.convergents.slice(
        0, Math.min(solved.convergents.length, solved.attack.index + 2));
      table(convStep, ["#", "k", "d"],
        shownConvergents.map(function (pair, index) {
          return [index + 1, shortHex(pair.k, 6), shortHex(pair.d, 6)];
        }), solved.attack.index);

      /* Step 3: validate the candidate. */
      const test = step(steps, "Test each candidate for a valid key");
      para(test, "For a candidate \\((k, d)\\): \\((e d - 1)\\) must divide evenly by " +
        "\\(k\\) to give \\(\\varphi(n)\\), and \\(n - \\varphi(n) + 1\\) must split into " +
        "two factors that multiply back to \\(n\\). Convergent #" +
        (solved.attack.index + 1) + " survives every check:");
      table(test, ["value", "recovered"], [
        ["d", shortHex(solved.attack.d, 10)],
        ["p", shortHex(solved.attack.p, 10)],
        ["q", shortHex(solved.attack.q, 10)],
        ["p·q", solved.attack.p * solved.attack.q === solved.n ? "= n ✓" : "≠ n"]
      ]);
      callout(test, "good",
        "The recovered p and q multiply back to n, so the private key is fully broken.");

      /* Step 4: decrypt. */
      const decrypt = step(steps, "Decrypt with the recovered d");
      para(decrypt, "With \\(d\\) in hand, \\(m = c^d \\bmod n\\) and the bytes read straight " +
        "back as text:");
      codeBlock(decrypt, solved.plaintext.trim(), "artifact");

      result(root, solved.flag, status,
        "A too-large public exponent exposed a small private exponent; Wiener's attack recovered it.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the walkthrough: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: FFT peak finding for WaveCode 1
   * ------------------------------------------------------------------ */

  function drawSpectrum(canvas, magnitudes, sampleRate, highlight) {
    const width = 900;
    const height = 260;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#070b16";
    ctx.fillRect(0, 0, width, height);

    const bins = magnitudes.length;
    let peak = 0;
    for (let i = 1; i < bins; i++) if (magnitudes[i] > peak) peak = magnitudes[i];
    const scale = peak > 0 ? (height - 30) / Math.sqrt(peak) : 1;

    ctx.strokeStyle = "#7ee0d0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < bins; i++) {
      const x = (i / bins) * width;
      const y = height - Math.sqrt(magnitudes[i]) * scale - 10;
      if (i === 1) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    if (highlight) {
      const x = (highlight.bin / bins) * width;
      ctx.strokeStyle = "#fb7185";
      ctx.beginPath();
      ctx.moveTo(x, 10);
      ctx.lineTo(x, height - 10);
      ctx.stroke();
      ctx.fillStyle = "#fb7185";
      ctx.font = "12px ui-monospace, monospace";
      ctx.fillText(highlight.label, Math.min(x + 6, width - 90), 22);
    }

    ctx.fillStyle = "#9aa6c4";
    ctx.font = "12px ui-monospace, monospace";
    ctx.fillText("0 Hz", 6, height - 4);
    ctx.fillText((sampleRate / 2).toFixed(0) + " Hz", width - 80, height - 4);
  }

  function solveWavecode1(text) {
    const parsed = parseCsv(text);
    const magnitudes = fftMagnitudes(parsed.samples);
    const binHz = parsed.sampleRate / parsed.samples.length;

    const peaks = [];
    for (let i = 2; i < magnitudes.length; i++) {
      if (magnitudes[i] > magnitudes[i - 1] && magnitudes[i] >= magnitudes[i + 1]) {
        peaks.push({ bin: i, hz: i * binHz, magnitude: magnitudes[i] });
      }
    }
    peaks.sort(function (a, b) { return b.magnitude - a.magnitude; });
    const top = peaks.filter(function (peak) { return peak.magnitude > 1; }).slice(0, 5);
    const strongest = top[0];
    const rounded = Math.round(strongest.hz);

    return {
      parsed: parsed,
      magnitudes: magnitudes,
      binHz: binHz,
      top: top,
      strongest: strongest,
      rounded: rounded,
      flag: "flag{" + rounded + "}"
    };
  }

  function runWavecode1(root, config, status) {
    say(status, "", "Reading beacon.csv and running the FFT…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
      const solved = solveWavecode1(text);
      const steps = stepList(root);

      /* Step 1: measure. */
      const measure = step(steps, "Measure the recording");
      para(measure, "The CSV is one summed amplitude per timestamp. The spacing between " +
        "timestamps gives the sample rate, and the number of samples fixes the frequency " +
        "resolution of the transform:");
      stats(measure, [
        { value: solved.parsed.samples.length.toLocaleString(), label: "samples" },
        { value: solved.parsed.sampleRate.toFixed(0) + " Hz", label: "sample rate" },
        { value: (solved.parsed.lastTime - solved.parsed.firstTime).toFixed(2) + " s", label: "duration" },
        { value: solved.binHz.toFixed(2) + " Hz", label: "bin width" }
      ]);

      /* Step 2: spectrum. */
      const transform = step(steps, "Transform to the frequency domain");
      const canvas = element("canvas");
      transform.appendChild(canvas);
      para(transform, "An iterative radix-2 FFT turns the waveform into the spectrum " +
        "below. The strongest tone is the tallest peak; a square-root vertical scale keeps " +
        "the smaller components visible.");
      drawSpectrum(canvas, solved.magnitudes, solved.parsed.sampleRate, {
        bin: solved.strongest.bin,
        label: solved.strongest.hz.toFixed(1) + " Hz"
      });

      /* Step 3: rank the peaks. */
      const peaks = step(steps, "Rank the spectral peaks");
      table(peaks, ["rank", "bin", "frequency", "magnitude"],
        solved.top.map(function (peak, index) {
          return [index + 1, peak.bin, peak.hz.toFixed(2) + " Hz", peak.magnitude.toFixed(1)];
        }), 0);

      /* Step 4: convert. */
      const convert = step(steps, "Convert the winning peak into the flag");
      para(convert, "The strongest peak lands on bin " + solved.strongest.bin + ", i.e. " +
        solved.strongest.hz.toFixed(3) + " Hz. Round to the nearest whole number and wrap " +
        "it the way the prompt asks:");
      codeBlock(convert,
        "frequency = bin × (sampleRate / sampleCount)\n" +
        "          = " + solved.strongest.bin + " × " + solved.binHz.toFixed(4) + "\n" +
        "          = " + solved.strongest.hz.toFixed(3) + " Hz\n" +
        "rounded   = " + solved.rounded + "\n" +
        "flag      = flag{" + solved.rounded + "}");

      result(root, solved.flag, status,
        "The tallest spectral peak, rounded to a whole hertz, is the answer.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the walkthrough: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: sum-of-sines channel decoding for WaveCode 2
   * ------------------------------------------------------------------ */

  function solveWavecode2(text) {
    const parsed = parseCsv(text);
    const magnitudes = fftMagnitudes(parsed.samples);
    const binHz = parsed.sampleRate / parsed.samples.length;
    const count = parsed.samples.length;

    const channels = [];
    for (let index = 0; index < 512; index++) {
      const hz = 8 + 4 * index;
      if (hz >= parsed.sampleRate / 2) break;
      const bin = Math.round(hz / binHz);
      const magnitude = magnitudes[bin] || 0;
      const symbol = Math.round((magnitude * 2 / count) * 128);
      channels.push({ index: index, hz: hz, bin: bin, magnitude: magnitude, symbol: symbol });
    }

    let used = channels.length;
    while (used > 0 && channels[used - 1].symbol === 0) used--;
    const frame = String.fromCharCode.apply(null, channels.slice(0, used).map(function (channel) {
      return channel.symbol;
    }));

    return {
      parsed: parsed,
      magnitudes: magnitudes,
      binHz: binHz,
      channels: channels.slice(0, used),
      frame: frame,
      flag: flagFromPayload(frame)
    };
  }

  function runWavecode2(root, config, status) {
    say(status, "", "Reading beacon.csv and measuring the channels…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
      const solved = solveWavecode2(text);
      const steps = stepList(root);

      /* Step 1: measure and transform. */
      const measure = step(steps, "Measure the recording and transform it");
      para(measure, "This beacon does not send a single tone. Per the encoding spec it " +
        "sets one ASCII symbol in the amplitude of every 4 Hz channel, starting at 8 Hz: " +
        "a sum of sine waves, one sine per character:");
      stats(measure, [
        { value: solved.parsed.samples.length.toLocaleString(), label: "samples" },
        { value: solved.parsed.sampleRate.toFixed(0) + " Hz", label: "sample rate" },
        { value: solved.binHz.toFixed(2) + " Hz", label: "bin width" },
        { value: solved.channels.length, label: "channels" }
      ]);
      const canvas = element("canvas");
      measure.appendChild(canvas);

      /* Step 2: read the channels. */
      const read = step(steps, "Read one symbol per channel");
      para(read, "For each slot \\(f_i = 8 + 4i\\) Hz, the magnitude \\(|X|\\) maps to a byte " +
        "via \\(\\operatorname{round}(\\,|X| \\cdot 2/N \\cdot 128\\,)\\). The first channels " +
        "decode as:");
      table(read, ["channel", "frequency", "bin", "|X|", "symbol"],
        solved.channels.slice(0, 16).map(function (channel) {
          return [
            channel.index,
            channel.hz + " Hz",
            channel.bin,
            channel.magnitude.toFixed(2),
            channel.symbol + (channel.symbol >= 32 && channel.symbol < 127
              ? " (" + String.fromCharCode(channel.symbol) + ")" : "")
          ];
        }));
      note(read, "Showing the first 16 of " + solved.channels.length + " channels.");

      /* Step 3: assemble the frame. */
      const frameStep = step(steps, "Assemble the frame");
      para(frameStep, "Concatenating every symbol in order rebuilds the transmitted " +
        "frame. The header WC2:LLLL: declares the payload length in hex.");
      codeBlock(frameStep, solved.frame, "artifact");

      drawSpectrum(canvas, solved.magnitudes, solved.parsed.sampleRate, null);

      result(root, solved.flag, status,
        "Each channel's amplitude carried one character; the assembled frame ends with the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the walkthrough: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Dispatcher
   * ------------------------------------------------------------------ */

  // Exported so the solvers can be unit-tested in node.
  const solvers = {
    fftMagnitudes: fftMagnitudes,
    parseCsv: parseCsv,
    wienerAttack: wienerAttack,
    modPow: modPow,
    bigIntToText: bigIntToText,
    integerSqrt: integerSqrt,
    continuedFractions: continuedFractions,
    convergents: convergents,
    modInverse: modInverse,
    interpolate: interpolate,
    interpolationMatrix: interpolationMatrix,
    decodeHamming: decodeHamming,
    flagFromPayload: flagFromPayload,
    solveHamming: solveHamming,
    solveReedSolomon: solveReedSolomon,
    solveWiener: solveWiener,
    solveWavecode1: solveWavecode1,
    solveWavecode2: solveWavecode2
  };
  if (typeof module !== "undefined" && module.exports) module.exports = solvers;
  if (typeof window !== "undefined") window.CTFSolvers = solvers;
  if (typeof document === "undefined") return;

  const boxes = Array.from(document.querySelectorAll(".demo[data-demo]"));
  if (!boxes.length) return;

  const runners = {
    hamming: runHamming,
    "reed-solomon": runReedSolomon,
    wiener: runWiener,
    "wavecode-1": runWavecode1,
    "wavecode-2": runWavecode2
  };

  for (const root of boxes) {
    const script = root.querySelector(".demo-config");
    if (!script) continue;
    let config;
    try {
      config = JSON.parse(script.textContent);
    } catch (error) {
      continue;
    }
    const runner = runners[root.dataset.demo];
    if (!runner) continue;
    const status = makeStatus(root);
    runner(root, config, status);
  }
})();
