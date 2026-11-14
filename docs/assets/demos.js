/*
 * In-browser solvers for the RazorHack 2026 showcase.
 *
 * Every demo downloads the real artifact from docs/dl/<slug>/ and runs the actual
 * attack in this page. There is no backend and nothing is uploaded. These are the
 * author's own post-event solutions, so the method is not hidden.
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

  function addActions(root, buttons) {
    const bar = element("div", "demo-actions");
    for (const spec of buttons) {
      const button = element("button", "button small", spec.label);
      button.type = "button";
      if (spec.onClick) button.addEventListener("click", spec.onClick);
      bar.appendChild(button);
    }
    root.appendChild(bar);
    return bar;
  }

  function answerRow(root, answer, onSubmit) {
    const row = element("div", "demo-answer");
    const input = element("input");
    input.type = "text";
    input.placeholder = "flag{...}";
    input.setAttribute("aria-label", "Your answer");
    input.autocomplete = "off";
    const button = element("button", "button small", "Check");
    button.type = "button";
    button.addEventListener("click", function () {
      const given = input.value.trim().toLowerCase();
      if (given) onSubmit(given, answer);
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") button.click();
    });
    row.appendChild(input);
    row.appendChild(button);
    root.appendChild(row);
    return row;
  }

  function loadArtifact(url) {
    return fetch(url, { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
      return response.text();
    });
  }

  /* ------------------------------------------------------------------ *
   * FFT (iterative radix-2)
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
          const tr = re[b] * curR - im[b] * curI;
          const ti = re[b] * curI + im[b] * curR;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
          const nextR = curR * wr - curI * wi;
          curI = curR * wi + curI * wr;
          curR = nextR;
        }
      }
    }

    const mags = new Float64Array(n >> 1);
    for (let i = 0; i < (n >> 1); i++) mags[i] = Math.hypot(re[i], im[i]);
    return mags;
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
    const step = samples.length > 1 ? (lastTime - firstTime) / (samples.length - 1) : 1;
    return { samples: samples, sampleRate: 1 / step };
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

  function wienerAttack(e, n) {
    for (const candidate of convergents(continuedFractions(e, n))) {
      const k = candidate.k;
      const d = candidate.d;
      if (k === 0n || d === 0n) continue;
      if ((e * d - 1n) % k !== 0n) continue;
      const phi = (e * d - 1n) / k;
      const s = n - phi + 1n;
      const discriminant = s * s - 4n * n;
      if (discriminant < 0n) continue;
      const root = integerSqrt(discriminant);
      if (root * root !== discriminant) continue;
      const p = (s + root) / 2n;
      const q = (s - root) / 2n;
      if (p * q === n) return { d: d, p: p, q: q };
    }
    return null;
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

  function interpolate(points) {
    const count = points.length;
    const matrix = points.map(function (point) {
      const row = [];
      let power = 1;
      for (let i = 0; i < count; i++) {
        row.push(power);
        power = (power * point.x) % FIELD;
      }
      row.push(point.y % FIELD);
      return row;
    });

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
   * Answer checking shared by every demo
   * ------------------------------------------------------------------ */

  function reportAnswer(given, expected, status) {
    const normalise = function (value) {
      return value.trim().toLowerCase().replace(/\s+/g, "");
    };
    if (!expected) return;
    if (normalise(given) === normalise(expected)) {
      say(status, "good", "Correct — " + expected);
    } else {
      say(status, "bad", "Not the flag for this instance. The output above is the recovered data; wrap the payload in flag{...}.");
    }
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
    const index = table[[s1, s2, s3].join(",")];
    const fixed = bits.slice();
    const corrected = index !== undefined && index >= 0;
    if (corrected) fixed[index] ^= 1;
    return {
      nibble: (fixed[2] << 3) | (fixed[4] << 2) | (fixed[5] << 1) | fixed[6],
      corrected: corrected
    };
  }

  function runHamming(root, config, status) {
    say(status, "", "Downloading msg.txt…");
    loadArtifact(config.artifacts["msg.txt"]).then(function (text) {
      const words = text.split(/\r?\n/)
        .map(function (line) { return line.trim(); })
        .filter(function (line) { return /^[01]{7}$/.test(line); });

      if (!words.length) throw new Error("no 7-bit codewords found");

      const bytes = [];
      let repaired = 0;
      for (let i = 0; i + 1 < words.length; i += 2) {
        const high = decodeHamming(words[i]);
        const low = decodeHamming(words[i + 1]);
        if (high.corrected) repaired++;
        if (low.corrected) repaired++;
        bytes.push((high.nibble << 4) | low.nibble);
      }

      const message = new TextDecoder().decode(new Uint8Array(bytes));
      root.appendChild(element("p", "panel-note",
        words.length + " codewords · " + bytes.length + " bytes · " +
        repaired + " flipped bits located by the parity syndromes."));
      root.appendChild(element("pre", "artifact", message));

      say(status, "good", "Recovered payload: " + message);
      answerRow(root, config.answer, function (given, expected) {
        reportAnswer(given, expected, status);
      });
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Demo: GF(257) erasure decoding — Recalculating... Make a U-Turn
   * ------------------------------------------------------------------ */

  function runReedSolomon(root, config, status) {
    say(status, "", "Downloading flight_plan.dat…");
    loadArtifact(config.artifacts["flight_plan.dat"]).then(function (text) {
      const rows = text.split(/\r?\n/)
        .map(function (line) { return line.trim(); })
        .filter(function (line) { return line.length > 0; });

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
        message += coefficients.map(function (value) {
          return String.fromCharCode(value);
        }).join("");
      }

      const printable = message.replace(/\u0000+$/g, "");
      root.appendChild(element("p", "panel-note",
        rows.length + " blocks · " + erasures + " erasures · decoded with an 8-point " +
        "Lagrange/Vandermonde system over GF(257)."));

      const output = element("pre", "artifact", printable.replace(/\u0000/g, ""));
      root.appendChild(output);

      say(status, "good", "Recovered flight plan above — it ends in the flag.");
      answerRow(root, config.answer, function (given, expected) {
        reportAnswer(given, expected, status);
      });
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }


  /* ------------------------------------------------------------------ *
   * Demo: RSA with small d — Droning On
   * ------------------------------------------------------------------ */

  function runWiener(root, config, status) {
    say(status, "", "Downloading encrypted.txt…");
    loadArtifact(config.artifacts["encrypted.txt"]).then(function (text) {
      const values = {};
      for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^\s*([enc])\s*=\s*(0x[0-9a-fA-F]+|\d+)/);
        if (match) values[match[1]] = BigInt(match[2]);
      }
      if (!values.e || !values.n || !values.c) throw new Error("missing e, n or c");

      const attack = wienerAttack(values.e, values.n);
      if (!attack) throw new Error("Wiener's attack did not converge");

      const plaintext = bigIntToText(modPow(values.c, attack.d, values.n));

      root.appendChild(element("p", "panel-note",
        "The continued fraction of e/n produced d as a convergent; p and q fall out " +
        "of the resulting quadratic, and c decrypts with d."));

      const table = element("table");
      table.innerHTML =
        "<tr><th>value</th><th>recovered</th></tr>" +
        "<tr><td>d</td><td><code>" + attack.d.toString(16).slice(0, 24) + "…</code></td></tr>" +
        "<tr><td>p</td><td><code>" + attack.p.toString(16).slice(0, 24) + "…</code></td></tr>" +
        "<tr><td>q</td><td><code>" + attack.q.toString(16).slice(0, 24) + "…</code></td></tr>";
      root.appendChild(table);
      root.appendChild(element("pre", "artifact", plaintext));

      say(status, "good", "Decrypted plaintext shown above.");
      answerRow(root, config.answer, function (given, expected) {
        reportAnswer(given, expected, status);
      });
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

  function runWavecode1(root, config, status) {
    say(status, "", "Downloading beacon.csv and running the FFT…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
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
      const top = peaks.slice(0, 5);

      const canvas = element("canvas");
      root.appendChild(canvas);
      const strongest = top[0];
      drawSpectrum(canvas, magnitudes, parsed.sampleRate, {
        bin: strongest.bin,
        label: strongest.hz.toFixed(1) + " Hz"
      });

      const table = element("table");
      table.innerHTML = "<tr><th>rank</th><th>frequency</th><th>magnitude</th></tr>" +
        top.map(function (peak, index) {
          return "<tr><td>" + (index + 1) + "</td><td>" + peak.hz.toFixed(2) + " Hz</td><td>" +
            peak.magnitude.toFixed(1) + "</td></tr>";
        }).join("");
      root.appendChild(table);

      say(status, "good", "Strongest component: " + strongest.hz.toFixed(2) +
        " Hz - round it to the nearest whole number.");
      answerRow(root, config.answer, function (given, expected) {
        reportAnswer(given, expected, status);
      });
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }


  /* ------------------------------------------------------------------ *
   * Demo: sum-of-sines channel decoding — WaveCode 2
   * ------------------------------------------------------------------ */

  function runWavecode2(root, config, status) {
    say(status, "", "Downloading beacon.csv and reading the channel amplitudes…");
    loadArtifact(config.artifacts["beacon.csv"]).then(function (text) {
      const parsed = parseCsv(text);
      const magnitudes = fftMagnitudes(parsed.samples);
      const binHz = parsed.sampleRate / parsed.samples.length;
      const count = parsed.samples.length;

      const symbols = [];
      for (let channel = 0; channel < 512; channel++) {
        const frequency = 8 + 4 * channel;
        if (frequency >= parsed.sampleRate / 2) break;
        const bin = Math.round(frequency / binHz);
        const magnitude = magnitudes[bin] || 0;
        symbols.push(Math.round((magnitude * 2 / count) * 128));
      }

      let end = symbols.length;
      while (end > 0 && symbols[end - 1] === 0) end--;
      const frame = String.fromCharCode.apply(null, symbols.slice(0, end));

      const canvas = element("canvas");
      root.appendChild(canvas);
      drawSpectrum(canvas, magnitudes, parsed.sampleRate, null);

      root.appendChild(element("p", "panel-note",
        "Each 4 Hz channel starting at 8 Hz carries one ASCII symbol in its amplitude."));
      root.appendChild(element("pre", "artifact", frame));

      say(status, "good", "Decoded frame: " + frame);
      answerRow(root, config.answer, function (given, expected) {
        reportAnswer(given, expected, status);
      });
    }).catch(function (error) {
      say(status, "bad", "Could not run the demo: " + error.message);
    });
  }

  /* ------------------------------------------------------------------ *
   * Dispatcher
   * ------------------------------------------------------------------ */

  // Exported so the solvers can be unit-tested in node (see tools/verify_site.py).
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
    decodeHamming: decodeHamming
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

