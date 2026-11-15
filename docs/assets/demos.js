/*
 * In-browser solvers for the RazorHack 2026 showcase.
 *
 * Every demo downloads the real artifact from docs/dl/<slug>/ and runs the actual
 * attack in this page, printing each intermediate value as it goes. There is no
 * backend, nothing is uploaded, and no stored answer is consulted: the flag shown
 * at the end is derived from the computation the page just performed.
 *
 * The compute functions (`solve*`) are pure — text in, structured result out — so
 * the same code the browser renders can be exercised from node.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ *
   * Shared UI helpers
   * ------------------------------------------------------------------ */

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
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

  function loadArtifact(url) {
    return fetch(url, { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
      return response.text();
    });
  }

  /* A numbered list of solver steps, rendered before the result. */
  function stepList(root) {
    const section = element("section", "demo-work");
    section.appendChild(element("h3", null, "Solver working"));
    const list = element("ol", "demo-steps");
    section.appendChild(list);
    root.appendChild(section);
    return list;
  }

  function step(list, title, preText) {
    const item = element("li", "demo-step");
    item.appendChild(element("h4", null, title));
    if (preText !== undefined) item.appendChild(element("pre", "artifact", preText));
    list.appendChild(item);
    return item;
  }

  function stepTable(item, headers, rows) {
    const table = element("table");
    const head = element("tr");
    for (const header of headers) head.appendChild(element("th", null, header));
    table.appendChild(head);
    for (const row of rows) {
      const tr = element("tr");
      for (const cell of row) tr.appendChild(element("td", null, String(cell)));
      table.appendChild(tr);
    }
    item.appendChild(table);
    return table;
  }

  /* The outcome of the computation, plus a box that checks whatever the visitor
   * types against *that* value (never against a canned string in the page). */
  function result(root, flag, status, doneText) {
    root.appendChild(element("p", "demo-flag", "Recovered flag: " + flag));
    say(status, "good", doneText || "Solver finished — " + flag);

    const row = element("div", "demo-answer");
    const input = element("input");
    input.type = "text";
    input.placeholder = "type the flag to confirm";
    input.setAttribute("aria-label", "Confirm the recovered flag");
    input.autocomplete = "off";
    const button = element("button", "button small", "Confirm");
    button.type = "button";
    const check = function () {
      const given = input.value.trim().toLowerCase().replace(/\s+/g, "");
      if (!given) return;
      if (given === flag.toLowerCase()) {
        say(status, "good", "Match — " + flag);
      } else {
        say(status, "bad", "Not that one. The working above produced a different value.");
      }
    };
    button.addEventListener("click", check);
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") check();
    });
    row.appendChild(input);
    row.appendChild(button);
    root.appendChild(row);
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
   * Demo: Hamming(7,4) — Singularity Upset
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
    say(status, "", "Downloading msg.txt…");
    loadArtifact(config.artifacts["msg.txt"]).then(function (text) {
      const solved = solveHamming(text);
      const steps = stepList(root);

      step(steps, "1 · Read the codewords",
        "Each line is one 7-bit Hamming(7,4) word: 4 data bits, 3 parity bits.\n" +
        "Words in file: " + solved.words.length + "\n\n" +
        solved.words.slice(0, 4).join("\n"));

      const item = step(steps, "2 · Check each word's parity syndromes");
      item.appendChild(element("p", null,
        "s1, s2 and s3 re-derive the parity checks. A nonzero syndrome names the " +
        "flipped bit; 0,0,0 means the word was already clean. First six words:"));
      stepTable(item, ["word", "s1 s2 s3", "flip", "nibble"],
        solved.pairs.slice(0, 3).flatMap(function (pair) {
          return [pair.high, pair.low].map(function (word) {
            return [
              word.bits.join(""),
              word.syndrome.replace(/,/g, " "),
              word.corrected ? "bit " + word.index : "none",
              word.nibble.toString(2).padStart(4, "0")
            ];
          });
        }));
      item.appendChild(element("p", "panel-note",
        solved.pairs.length * 2 + " words checked · " + solved.repaired +
        " were carrying a flipped bit and were repaired."));

      step(steps, "3 · Pack two nibbles per byte",
        solved.bytes.map(function (value) {
          return "0x" + value.toString(16).padStart(2, "0");
        }).join(" ") + "\n\nASCII: " + JSON.stringify(solved.message));

      result(root, solved.flag, status,
        "Solver finished — the flag is the ASCII text it packed.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: GF(257) erasure decoding — Recalculating... Make a U-Turn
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
      if (!coefficients) throw new Error("singular system — wrong erasure set");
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
    say(status, "", "Downloading flight_plan.dat…");
    loadArtifact(config.artifacts["flight_plan.dat"]).then(function (text) {
      const solved = solveReedSolomon(text);
      const steps = stepList(root);
      const first = solved.blocks[0];

      step(steps, "1 · Read the damaged codewords",
        solved.rows[0] + "\n" + solved.rows[1] + "\n\n" +
        "12 symbols per block, three hex digits each; \"???\" is an erasure.\n" +
        "Blocks: " + solved.rows.length + " · erasures: " + solved.erasures);

      const item = step(steps, "2 · Solve one block in GF(257)");
      item.appendChild(element("p", null,
        "The eight surviving symbols give eight points (x, y). A degree-7 " +
        "polynomial fits them exactly, so build the 8×8 Vandermonde system and " +
        "eliminate over the prime field 257. Points used from block 1:"));
      stepTable(item, ["x", "y (dec)", "y (hex)"],
        first.points.map(function (point) {
          return [point.x, point.y, "0x" + point.y.toString(16).padStart(3, "0")];
        }));

      step(steps, "3 · Read the coefficients back as ASCII",
        first.coefficients.map(function (value, index) {
          const glyph = value >= 32 && value < 127 ? JSON.stringify(String.fromCharCode(value)) : "·";
          return "a" + index + " = " + String(value).padStart(3, " ") + "  → " + glyph;
        }).join("\n"));

      step(steps, "4 · Repeat for all " + solved.blocks.length + " blocks", solved.printable);

      result(root, solved.flag, status,
        "Solver finished — the flight plan it rebuilt carries the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: RSA with small d — Droning On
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
    const plaintext = bigIntToText(modPow(values.c, attack.d, values.n));

    return {
      e: values.e,
      n: values.n,
      c: values.c,
      terms: terms,
      convergents: convergents(terms).slice(0, 6),
      totalConvergents: convergents(terms).length,
      attack: attack,
      plaintext: plaintext,
      flag: flagFromPayload(plaintext)
    };
  }

  function runWiener(root, config, status) {
    say(status, "", "Downloading encrypted.txt…");
    loadArtifact(config.artifacts["encrypted.txt"]).then(function (text) {
      const solved = solveWiener(text);
      const steps = stepList(root);

      step(steps, "1 · Read the public key and ciphertext",
        "e = " + shortHex(solved.e, 8) + "\n" +
        "n = " + shortHex(solved.n, 8) + "\n" +
        "c = " + shortHex(solved.c, 8) + "\n\n" +
        "e and n are " + solved.e.toString(2).length + " bits; the private exponent d is " +
        solved.attack.d.toString(2).length + " bits, which is what makes this breakable.");

      const item = step(steps, "2 · Expand e/n as a continued fraction");
      item.appendChild(element("p", null,
        "Wiener's theorem: when d < n^0.25, d/k appears as a convergent of e/n. " +
        "The first six convergents (k, d) are:"));
      stepTable(item, ["#", "k", "d"],
        solved.convergents.map(function (pair, index) {
          return [index + 1, shortHex(pair.k, 6), shortHex(pair.d, 6)];
        }));

      const win = step(steps, "3 · Test each convergent as (k, d)");
      win.appendChild(element("p", null,
        "For a candidate (k, d), φ(n) = (ed − 1)/k must be a whole number, and " +
        "n − φ + 1 with a square discriminant gives p and q. Convergent #" +
        (solved.attack.index + 1) + " passed that test:"));
      stepTable(win, ["value", "recovered"], [
        ["d", shortHex(solved.attack.d, 10)],
        ["p", shortHex(solved.attack.p, 10)],
        ["q", shortHex(solved.attack.q, 10)],
        ["p·q", solved.attack.p * solved.attack.q === solved.n ? "= n ✓" : "≠ n"]
      ]);

      step(steps, "4 · Decrypt with the recovered d",
        "m = c^d mod n, then read the bytes as text:\n\n" + solved.plaintext.trim());

      result(root, solved.flag, status,
        "Solver finished — the decrypted dispatch contains the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: FFT peak finding — WaveCode 1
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
    say(status, "", "Downloading beacon.csv and running the FFT…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
      const solved = solveWavecode1(text);
      const steps = stepList(root);

      step(steps, "1 · Measure the recording",
        "Samples: " + solved.parsed.samples.length +
        "\nSample rate: " + solved.parsed.sampleRate.toFixed(3) + " Hz" +
        "\nDuration: " + (solved.parsed.lastTime - solved.parsed.firstTime).toFixed(6) + " s" +
        "\nBin width: " + solved.binHz.toFixed(4) + " Hz (sampleRate / sampleCount)" +
        "\nNyquist: " + (solved.parsed.sampleRate / 2).toFixed(1) + " Hz");

      const canvas = element("canvas");
      const spectrum = step(steps, "2 · Transform to the frequency domain");
      spectrum.appendChild(element("p", null,
        "The CSV holds one summed amplitude per timestamp. An iterative radix-2 " +
        "FFT turns those samples into the spectrum below (square-root vertical " +
        "scale, so small components stay visible)."));
      spectrum.appendChild(canvas);

      const item = step(steps, "3 · List the strongest spectral peaks");
      stepTable(item, ["rank", "bin", "frequency", "magnitude"],
        solved.top.map(function (peak, index) {
          return [index + 1, peak.bin, peak.hz.toFixed(2) + " Hz", peak.magnitude.toFixed(1)];
        }));

      step(steps, "4 · Convert the winner into the submission format",
        "Strongest peak: bin " + solved.strongest.bin + " → " +
        solved.strongest.hz.toFixed(3) + " Hz\n" +
        "Round to the nearest whole number: " + solved.rounded + "\n" +
        "Wrap it the way the prompt describes: flag{<number>}");

      drawSpectrum(canvas, solved.magnitudes, solved.parsed.sampleRate, {
        bin: solved.strongest.bin,
        label: solved.strongest.hz.toFixed(1) + " Hz"
      });

      result(root, solved.flag, status,
        "Solver finished — the peak frequency, rounded, is the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: sum-of-sines channel decoding — WaveCode 2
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
    say(status, "", "Downloading beacon.csv and reading the channel amplitudes…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
      const solved = solveWavecode2(text);
      const steps = stepList(root);
      const canvas = element("canvas");

      const spectrum = step(steps, "1 · Measure the recording, then transform it");
      spectrum.appendChild(element("p", null,
        "Samples: " + solved.parsed.samples.length +
        " · sample rate: " + solved.parsed.sampleRate.toFixed(1) + " Hz" +
        " · bin width: " + solved.binHz.toFixed(4) + " Hz. " +
        "Instead of one peak, this beacon carries a symbol in the amplitude of " +
        "every 4 Hz channel starting at 8 Hz."));
      spectrum.appendChild(canvas);

      const item = step(steps, "2 · Read one ASCII symbol per channel");
      stepTable(item, ["channel", "frequency", "bin", "|X|", "symbol"],
        solved.channels.slice(0, 12).map(function (channel) {
          return [
            channel.index,
            channel.hz + " Hz",
            channel.bin,
            channel.magnitude.toFixed(2),
            channel.symbol + (channel.symbol >= 32 && channel.symbol < 127
              ? " (" + String.fromCharCode(channel.symbol) + ")" : "")
          ];
        }));
      item.appendChild(element("p", "panel-note",
        "Showing the first 12 of " + solved.channels.length + " channels. " +
        "The amplitude is scaled by 2/N × 128, which maps it onto a byte."));

      step(steps, "3 · Concatenate the symbols into a frame", solved.frame);

      drawSpectrum(canvas, solved.magnitudes, solved.parsed.sampleRate, null);

      result(root, solved.flag, status,
        "Solver finished — the frame it decoded ends with the flag.");
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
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
