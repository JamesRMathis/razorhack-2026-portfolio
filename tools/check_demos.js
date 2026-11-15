/* Minimal DOM shim so the browser demo code can be exercised from node. */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DL = path.join(ROOT, "docs/dl");

const ctxStub = new Proxy({}, {
  get(target, prop) {
    if (prop === "canvas") return { width: 0, height: 0 };
    return typeof target[prop] === "function" ? target[prop] : () => {};
  },
  set() { return true; }
});

class FakeNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.own = "";
    this.className = "";
    this.dataset = {};
    this.attrs = {};
    this.style = {};
    this.value = "";
  }
  set textContent(value) { this.own = String(value); this.children = []; }
  get textContent() {
    return this.own + this.children.map((child) => child.textContent).join("");
  }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute(key, value) { this.attrs[key] = value; }
  addEventListener() {}
  getContext() { return ctxStub; }
  querySelector() { return null; }
  click() {}
}

global.document = {
  createElement: (tag) => new FakeNode(tag),
  querySelectorAll: () => roots,
  body: { appendChild() {}, style: {} }
};
global.window = global;

const roots = [];

function makeRoot(demo, artifacts) {
  const root = new FakeNode("div");
  root.dataset = { demo };
  root.querySelector = (selector) =>
    selector === ".demo-config"
      ? { textContent: JSON.stringify({ demo, artifacts }) }
      : null;
  roots.push(root);
  return root;
}

function artifactUrl(slug, name) {
  return "artifact:" + slug + "/" + name;
}
global.fetch = (url) => {
  const rest = String(url).replace(/^artifact:/, "");
  return Promise.resolve({
    ok: true,
    text: () => Promise.resolve(fs.readFileSync(path.join(DL, rest), "utf8"))
  });
};

const cases = [
  ["singularity-upset", "hamming", "msg.txt", "flag{BRUH}"],
  ["recalculating-make-a-u-turn", "reed-solomon", "flight_plan.dat", "flag{reed_between_the_lines}"],
  ["droning-on", "wiener", "encrypted.txt", "flag{choose_e_not_d}"],
  ["wavecode-1", "wavecode-1", "beacon.csv", "flag{1373}"],
  ["wavecode-2", "wavecode-2", "beacon.csv", "flag{distress_1e4ffc939df07235}"]
];

const rootsByCase = cases.map(([slug, demo, file]) =>
  makeRoot(demo, { [file]: artifactUrl(slug, file) }));

require(path.join(ROOT, "docs/assets/demos.js"));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function collect(node, className, out) {
  if (node.className === className) out.push(node);
  for (const child of node.children || []) collect(child, className, out);
  return out;
}

(async () => {
  await wait(2000);
  let failures = 0;

  cases.forEach(([slug, , file, expected], index) => {
    const root = rootsByCase[index];
    const text = root.textContent;
    const steps = collect(root, "demo-step", []);
    const titles = steps.map((node) => node.children[0].textContent);
    const flagOk = text.includes("Recovered flag: " + expected);
    const stepsOk = steps.length >= 3;
    const ok = flagOk && stepsOk;
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${slug.padEnd(30)} ` +
      `${steps.length} steps, flag=${flagOk ? "recovered" : "MISSING"}`);
    for (const title of titles) console.log("        · " + title);
  });

  /* The demo config in the built page must not carry a stored answer. */
  for (const [slug] of cases) {
    const page = fs.readFileSync(path.join(ROOT, "docs/c", slug, "index.html"), "utf8");
    const match = page.match(/class="demo-config">([^<]*)</);
    const config = match ? JSON.parse(match[1]) : null;
    const clean = config && !Object.prototype.hasOwnProperty.call(config, "answer");
    if (!clean) {
      failures++;
      console.log(`FAIL  ${slug.padEnd(30)} demo config still embeds an answer`);
    }
  }

  console.log(failures ? `\n${failures} demo check(s) failed` : "\nall demo checks passed");
  process.exit(failures ? 1 : 0);
})();
