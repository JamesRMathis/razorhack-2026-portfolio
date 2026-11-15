#!/usr/bin/env python3
"""Build the GitHub Pages showcase in ``docs/``.

Inputs
------
``tools/site_manifest.yml``   presentation metadata (mode, quest, demo, service)
``challenges/*/*/challenge.yml``  the real ctfcli metadata (source of truth)
``challenges/*/*/README.md``      competitor-facing description
``challenges/*/*/solution/``      writeup, rendered as a collapsed "how the solve works"

Outputs
-------
``docs/data/challenges.json``  machine-readable card index
``docs/data/answers.json``     post-event answer key (reference only; the demos compute their own)
``docs/dl/<slug>/...``         curated copies of each ``dist/``
``docs/c/<slug>/index.html``   one shareable page per challenge
``docs/index.html``            the catalog

Run from the repository root:

    python3 tools/build_site.py
"""

from __future__ import annotations

import html
import json
import re
import shutil
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
MANIFEST = ROOT / "tools" / "site_manifest.yml"

DIFFICULTY_LABELS = {"easy": "Easy", "medium": "Medium", "hard": "Hard"}
MODE_LABELS = {
    "browser-demo": "Playable in browser",
    "download": "Download &amp; solve",
    "service-http": "Live service",
    "service-tcp": "Live service (TCP)",
    "physical": "In-person / physical",
}
QUEST_ORDER = [
    "Arc 1 - The Prologue",
    "Arc 2 - Buildup",
    "Arc 3 - The Chaos",
    "Quest - Flight Plan",
    "Quest - WaveCode",
    "Quest - Culture Shock",
]


# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #

def esc(value) -> str:
    return html.escape(str(value), quote=True)


def human_size(num_bytes: int) -> str:
    if num_bytes < 1024:
        return f"{num_bytes} B"
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.0f} kB"
    return f"{num_bytes / (1024 * 1024):.1f} MB"


def difficulty_of(tags):
    for tag in tags:
        if str(tag).lower() in DIFFICULTY_LABELS:
            return str(tag).lower()
    return "unknown"


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def inline_markdown(text: str) -> str:
    """Escape then apply the inline subset used by the writeups."""
    text = esc(text)
    text = re.sub(r"`([^`]+)`", r"<code>\1</code>", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', text)
    return text


def markdown_to_html(source: str) -> str:
    """Render the small Markdown subset used by solution writeups."""
    lines = source.replace("\r\n", "\n").split("\n")
    out = []
    in_code = False
    in_list = False

    def close_list():
        nonlocal in_list
        if in_list:
            out.append("</ul>")
            in_list = False

    for raw in lines:
        line = raw.rstrip()

        if line.startswith("```"):
            close_list()
            if in_code:
                out.append("</pre>")
                in_code = False
            else:
                out.append('<pre class="code">')
                in_code = True
            continue

        if in_code:
            out.append(esc(raw))
            continue

        if not line.strip():
            close_list()
            continue

        heading = re.match(r"^(#{1,4})\s+(.*)$", line)
        if heading:
            close_list()
            level = min(len(heading.group(1)) + 1, 5)
            out.append(f"<h{level}>{inline_markdown(heading.group(2))}</h{level}>")
            continue

        bullet = re.match(r"^\s*(?:[-*+]|\d+\.)\s+(.*)$", line)
        if bullet:
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append(f"<li>{inline_markdown(bullet.group(1))}</li>")
            continue

        close_list()
        out.append(f"<p>{inline_markdown(line)}</p>")

    close_list()
    if in_code:
        out.append("</pre>")
    return "\n".join(out)


def read_writeup(challenge_dir: Path) -> str:
    for name in ("solution.md", "README.md", "writeup.md"):
        candidate = challenge_dir / "solution" / name
        if candidate.is_file():
            return candidate.read_text(encoding="utf-8", errors="replace")
    return ""


def copy_artifacts(slug: str, challenge_dir: Path):
    source = challenge_dir / "dist"
    target = DOCS / "dl" / slug
    if target.exists():
        shutil.rmtree(target)
    files = []
    if not source.is_dir():
        return files
    for path in sorted(source.rglob("*")):
        if not path.is_file() or path.name in {".gitkeep", ".DS_Store"}:
            continue
        relative = path.relative_to(source)
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, destination)
        files.append({
            "name": relative.as_posix(),
            "url": f"dl/{slug}/{relative.as_posix()}",
            "size": human_size(path.stat().st_size),
        })
    return files


# --------------------------------------------------------------------------- #
# HTML templates
# --------------------------------------------------------------------------- #

PAGE_HEAD = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="stylesheet" href="{root}assets/style.css">
</head>
<body>
<header class="site-head">
  <a class="brand" href="{root}index.html">RazorHack&nbsp;2026 <span>challenge portfolio</span></a>
  <nav>
    <a href="{root}index.html#arcs">Arcs &amp; quests</a>
    <a href="{root}index.html#challenges">All challenges</a>
  </nav>
</header>
"""

PAGE_FOOT = """<footer class="site-foot">
  <p>Built and run for <strong>RazorHack 2026</strong>, University of Arkansas (Nov 6&ndash;8, 2026).
  Challenges authored by <strong>Lt. Niko Copernicus</strong> (James Mathis).</p>
  <p class="muted">The competition is over, so these instances are published in full: real artifacts and real flags.</p>
</footer>
</body>
</html>
"""

CHALLENGE_TEMPLATE = """
<main class="challenge">
  <p class="crumbs"><a href="{root}index.html#arcs">{quest}</a> <span>/</span> {name}</p>
  <h1>{name}</h1>
  <ul class="chips">
    <li class="chip">{category}</li>
    <li class="chip diff-{difficulty}">{difficulty_label}</li>
    <li class="chip mode-{mode}">{mode_label}</li>
    {extra_chips}
  </ul>

  <div class="hook">{description}</div>

  {artifacts_panel}
  {demo_panel}
  {service_panel}
  {physical_panel}
  {gallery_panel}
  {writeup_panel}

  <nav class="pager">{pager}</nav>
</main>
<script src="{root}assets/app.js"></script>
<script src="{root}assets/demos.js"></script>
"""


def chips_for(card):
    chips = []
    for tag in card["tags"]:
        chips.append(f'<li class="chip tag">{esc(tag)}</li>')
    if card["requirements"]:
        req = ", ".join(esc(r) for r in card["requirements"])
        chips.append(f'<li class="chip req">requires {req}</li>')
    return "\n    ".join(chips)


def artifacts_panel(card, root):
    if not card["artifacts"]:
        return ""
    items = "\n".join(
        f'<li><a href="{root}{esc(a["url"])}">{esc(a["name"])}</a>'
        f'<span class="size">{esc(a["size"])}</span></li>'
        for a in card["artifacts"]
    )
    return f"""
  <section class="panel">
    <h2>Files provided</h2>
    <ul class="downloads">{items}</ul>
  </section>"""


def demo_panel(card):
    if card["mode"] != "browser-demo":
        return ""
    config = {
        "demo": card["demo"],
        "artifacts": {a["name"]: "../../" + a["url"] for a in card["artifacts"]},
    }
    return f"""
  <section class="panel">
    <h2>Try it in your browser</h2>
    <p class="panel-note">The real artifact, solved by JavaScript in this page, with every
    intermediate value printed as it goes. Nothing is uploaded, there is no backend, and the
    flag shown at the end is derived from that run — no stored answer is read.</p>
    <div class="demo" data-demo="{esc(card['demo'])}">
      <script type="application/json" class="demo-config">{json.dumps(config)}</script>
    </div>
  </section>"""


def service_panel(card):
    if not card["mode"].startswith("service"):
        return ""
    relative = card["path"].split("challenges/", 1)[1]
    if card.get("service_url"):
        live = (f'<p class="live"><a class="button" href="{esc(card["service_url"])}" '
                f'target="_blank" rel="noopener">Open the live service &rarr;</a></p>')
    elif card["mode"] == "service-tcp":
        live = ('<p class="panel-note">Not deployed yet. Fly is the deployment target for this '
                'one; the commands are below.</p>')
    else:
        live = ('<p class="panel-note">Not deployed yet. This repository ships a Render '
                'blueprint (<code>render.yaml</code>); after the first deploy put the URL in '
                '<code>tools/site_manifest.yml</code> and re-run <code>tools/build_site.py</code>.</p>')

    if card["mode"] == "service-tcp":
        app_name = "razorhack-swarm-key-shuffle"
        note = ('<p class="panel-note">This is a raw TCP relay, so Render web services cannot '
                'host it. It ships a <code>fly.toml</code> for <a href="https://fly.io" '
                'rel="noopener">Fly.io</a>, which accepts arbitrary TCP ports.</p>')
        snippet = (
            f"cd challenges/{relative}\n"
            "fly launch --copy-config --no-deploy\n"
            f"fly secrets set FLAG='{card.get('answer') or 'flag{...}'}'\n"
            "fly ips allocate-v4        # raw nc needs a dedicated IPv4 (~$2/mo)\n"
            "fly deploy\n"
            f"# players: nc {app_name}.fly.dev 31337\n"
            "# free alternative: uncomment the TLS handler in fly.toml and connect with\n"
            f"# openssl s_client -quiet -connect {app_name}.fly.dev:31337"
        )
    else:
        note = ""
        snippet = f"cd challenges/{relative}\ndocker compose up --build"

    return f"""
  <section class="panel">
    <h2>Live service</h2>
    {live}{note}
    <pre class="code">{esc(snippet)}</pre>
  </section>"""


def physical_panel(card):
    if card["mode"] != "physical":
        return ""
    return """
  <section class="panel">
    <h2>In-person challenge</h2>
    <p>This one was played with physical props at the venue &mdash; shares handed out by
    game masters, printed share cards and NFC tags. There is no online instance, so the
    panel below covers the design and the solve.</p>
  </section>"""


def load_gallery(name):
    path = ROOT / "tools" / name
    if not path.is_file():
        raise SystemExit(f"missing gallery data file {path}")
    with path.open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def short_hex(value, keep=8):
    body = value[2:] if value.startswith("0x") else value
    if len(body) <= keep * 2:
        return value
    return f"0x{body[:keep]}&hellip;{body[-6:]}"


def gallery_panel(card, root):
    gallery = card.get("gallery")
    if not gallery:
        return ""

    stats = "".join(
        f'<li><strong>{esc(stat["value"])}</strong>{esc(stat["label"])}</li>'
        for stat in gallery.get("stats") or []
    )
    flyer = flyer_html(card)

    items = []
    for photo in gallery["photos"]:
        slug = photo["slug"]
        small = f'{root}assets/shares/{slug}-800.jpg'
        large = f'{root}assets/shares/{slug}-1200.jpg'
        for path in (small, large):
            if not (ROOT / "docs" / path.replace(root, "", 1)).is_file():
                raise SystemExit(f"gallery image missing: {path}")
        alt = esc(photo["title"])
        caption = esc(photo["caption"])
        items.append(f"""
      <li class="share">
        <a class="share-shot" href="{esc(large)}" data-lightbox data-caption="{caption}">
          <img src="{esc(small)}"
               srcset="{esc(small)} 800w, {esc(large)} 1200w"
               sizes="(min-width: 1000px) 250px, (min-width: 640px) 45vw, 90vw"
               width="{photo["width"]}" height="{photo["height"]}"
               loading="lazy" decoding="async" alt="{alt}">
          <span class="share-tag">share {photo["share"]:02d}</span>
        </a>
        <div class="share-body">
          <h3>{esc(photo["title"])}</h3>
          <p>{caption}</p>
          <dl>
            <dt>where</dt><dd class="where">{esc(photo["placement"])}</dd>
            <dt>point</dt><dd class="hex" title="{esc(photo["value"])}">{short_hex(photo["value"])}</dd>
            <dt>x</dt><dd>{photo["share"]}</dd>
          </dl>
        </div>
      </li>""")

    return f"""
  <section class="panel">
    <h2>{esc(gallery["title"])}</h2>
    <p class="gallery-lede">{esc(gallery["lede"])}</p>
    <ul class="gallery-stats">{stats}</ul>
    {flyer}
    <p class="panel-note">Click a photo for the full-size frame.</p>
    <ol class="shares">{''.join(items)}
    </ol>
    <p class="gallery-outro">{esc(gallery.get("outro", ""))}</p>
  </section>"""


def flyer_html(card):
    """Publish one printable prop as a download plus a rendered preview."""
    flyer = (card.get("gallery") or {}).get("flyer")
    if not flyer:
        return ""
    source = ROOT / flyer["source"]
    if not source.is_file():
        raise SystemExit(f"flyer source missing: {source}")
    target_dir = DOCS / "dl" / card["slug"]
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / flyer["download_name"]
    shutil.copy2(source, target)

    preview = f'{ROOT}/docs/assets/shares/{flyer["preview"]}'
    if not Path(preview).is_file():
        raise SystemExit(f"flyer preview missing: {preview}")
    preview_url = f'../../assets/shares/{flyer["preview"]}'
    download_url = f'../../dl/{card["slug"]}/{flyer["download_name"]}'
    text = esc(flyer["text"])

    return f"""
    <div class="flyer">
      <a class="flyer-shot" href="{esc(preview_url)}" data-lightbox data-caption="{text}">
        <img src="{esc(preview_url)}" width="{flyer["preview_width"]}"
             height="{flyer["preview_height"]}" loading="lazy" decoding="async"
             alt="{esc(flyer["title"])}">
      </a>
      <div class="flyer-text">
        <h3>{esc(flyer["title"])}</h3>
        <p>{text}</p>
        <p class="flyer-dl"><a class="button small" href="{esc(download_url)}" download>
          Download {esc(flyer["download_name"])}
          <span class="size">{human_size(target.stat().st_size)}</span></a></p>
      </div>
    </div>"""


def writeup_panel(card):
    if not card["writeupHtml"]:
        return ""
    return f"""
  <section class="panel">
    <h2>How the solve works <span class="spoiler-tag">spoilers</span></h2>
    <details class="writeup">
      <summary>Show the writeup</summary>
      <div class="writeup-body">{card["writeupHtml"]}</div>
    </details>
  </section>"""


def build_pages(cards):
    by_quest = {}
    for card in cards:
        by_quest.setdefault(card["quest"], []).append(card)

    for group in by_quest.values():
        for index, card in enumerate(group):
            pager = []
            if index > 0:
                previous = group[index - 1]
                pager.append(f'<a href="../{esc(previous["slug"])}/">&larr; {esc(previous["name"])}</a>')
            if index + 1 < len(group):
                following = group[index + 1]
                pager.append(f'<a href="../{esc(following["slug"])}/">{esc(following["name"])} &rarr;</a>')
            pager_html = "".join(pager) or '<a href="../../index.html">&larr; All challenges</a>'

            description_html = markdown_to_html(card["description"])

            page = (
                PAGE_HEAD.format(
                    title=f'{card["name"]} — RazorHack 2026',
                    description=f'{card["category"]} · {card["difficulty"]} · RazorHack 2026',
                    root="../../",
                )
                + CHALLENGE_TEMPLATE.format(
                    root="../../",
                    quest=esc(card["quest"]),
                    name=esc(card["name"]),
                    category=esc(card["category"]),
                    difficulty=esc(card["difficulty"]),
                    difficulty_label=DIFFICULTY_LABELS.get(card["difficulty"], "Unrated"),
                    mode=esc(card["mode"]),
                    mode_label=MODE_LABELS.get(card["mode"], "Challenge"),
                    extra_chips=chips_for(card),
                    description=description_html,
                    artifacts_panel=artifacts_panel(card, "../../"),
                    demo_panel=demo_panel(card),
                    service_panel=service_panel(card),
                    physical_panel=physical_panel(card),
                    gallery_panel=gallery_panel(card, "../../"),
                    writeup_panel=writeup_panel(card),
                    pager=pager_html,
                )
                + PAGE_FOOT
            )

            destination = DOCS / "c" / card["slug"] / "index.html"
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(page, encoding="utf-8")




CATALOG_CARD = """
      <article class="card mode-{mode}" data-mode="{mode}" data-difficulty="{difficulty}" data-name="{name_lower}">
        <header>
          <h3><a class="card-link" href="c/{slug}/index.html">{name}</a></h3>
          <ul class="chips small">
            <li class="chip">{category}</li>
            <li class="chip diff-{difficulty}">{difficulty_label}</li>
            <li class="chip mode-{mode}">{mode_label}</li>
          </ul>
        </header>
        <p class="card-hook">{hook}</p>
        <p class="card-actions">{actions}</p>
      </article>"""


def card_hook(card, limit=190):
    text = " ".join(line.strip() for line in card["description"].splitlines() if line.strip())
    text = re.sub(r"[`*]", "", text)
    if len(text) <= limit:
        return esc(text)
    return esc(text[:limit].rsplit(" ", 1)[0]) + "&hellip;"


def card_actions(card):
    # The whole card is a link (see .card-link::after), so this row is a visual
    # affordance only — no second focus stop duplicating the title link.
    return ('<span class="card-more">Details <span aria-hidden="true">&rarr;</span></span>')


def build_catalog(cards):
    grouped = {}
    for card in cards:
        grouped.setdefault(card["quest"], []).append(card)

    order = [q for q in QUEST_ORDER if q in grouped]
    order += [q for q in grouped if q not in order]

    sections = []
    for quest in order:
        body = "\n".join(
            CATALOG_CARD.format(
                slug=esc(card["slug"]),
                name=esc(card["name"]),
                name_lower=esc(card["name"].lower()),
                category=esc(card["category"]),
                difficulty=esc(card["difficulty"]),
                difficulty_label=DIFFICULTY_LABELS.get(card["difficulty"], "Unrated"),
                mode=esc(card["mode"]),
                mode_label=MODE_LABELS.get(card["mode"], "Challenge"),
                hook=card_hook(card),
                actions=card_actions(card),
            )
            for card in grouped[quest]
        )
        sections.append(f"""
    <section class="quest" id="{slugify(quest)}">
      <h2>{esc(quest)}</h2>
      <div class="cards">{body}
      </div>
    </section>""")

    counts = {mode: sum(1 for c in cards if c["mode"] == mode) for mode in MODE_LABELS}
    stats = " &middot; ".join(
        f'<strong>{counts[mode]}</strong> {MODE_LABELS[mode].replace("&amp;", "&")}'
        for mode in ("browser-demo", "download", "service-http", "service-tcp", "physical")
        if counts.get(mode)
    )

    return (
        PAGE_HEAD.format(
            title="RazorHack 2026 — Lt. Niko Copernicus (James Mathis) challenge portfolio",
            description="15 CTF challenges built and run for RazorHack 2026 at the University of Arkansas.",
            root="./",
        )
        + f"""
<main class="catalog">
  <section class="hero">
    <p class="eyebrow">RazorHack 2026 &middot; University of Arkansas &middot; Nov 6&ndash;8</p>
    <h1>Lt. Niko Copernicus <span class="alias">(James Mathis)</span><br><span>15 CTF challenges</span></h1>
    <p class="lede">
      I wrote, built and game-mastered these challenges for RazorHack 2026 inside the
      <em>Lost in Space / RazerPowerCo</em> story arc. They range from a 7-bit parity puzzle
      to a 63-share threshold scheme hidden in PNGs, an RSA keygen with a deliberately tiny
      private exponent, and DSP captures that have to be read out of crystal resonances.
    </p>
    <p class="lede">{stats}</p>
    <p class="lede muted">
      Five of them run a real solver in your browser against the real artifacts. The four
      Flask services deploy from this repo with one Render blueprint. Two were physical,
      in-person puzzles.
    </p>
  </section>

  <section class="filters" id="challenges">
    <label>Filter
      <select id="mode-filter">
        <option value="all">All modes</option>
        <option value="browser-demo">Playable in browser</option>
        <option value="download">Download &amp; solve</option>
        <option value="service-http">Live service</option>
        <option value="service-tcp">Live service (TCP)</option>
        <option value="physical">In-person</option>
      </select>
    </label>
    <label>Difficulty
      <select id="difficulty-filter">
        <option value="all">Any</option>
        <option value="easy">Easy</option>
        <option value="medium">Medium</option>
        <option value="hard">Hard</option>
      </select>
    </label>
    <label>Search
      <input id="name-filter" type="search" placeholder="challenge name">
    </label>
  </section>

  <div id="arcs">{''.join(sections)}
  </div>
</main>
<script src="assets/app.js"></script>
"""
        + PAGE_FOOT
    )


def main() -> None:
    DOCS.mkdir(exist_ok=True)
    (DOCS / "data").mkdir(exist_ok=True)
    (DOCS / "assets").mkdir(exist_ok=True)
    (DOCS / "c").mkdir(exist_ok=True)
    (DOCS / ".nojekyll").write_text("", encoding="utf-8")

    with MANIFEST.open(encoding="utf-8") as handle:
        instances = yaml.safe_load(handle)["instances"]

    cards = []
    answers = {}

    for entry in instances:
        challenge_dir = ROOT / entry["path"]
        metadata_path = challenge_dir / "challenge.yml"
        if not metadata_path.is_file():
            raise SystemExit(f"missing challenge.yml for {entry['slug']}")

        with metadata_path.open(encoding="utf-8") as handle:
            metadata = yaml.safe_load(handle)

        flags = []
        for entry_flag in metadata.get("flags") or []:
            if isinstance(entry_flag, str):
                flags.append(entry_flag)
            elif isinstance(entry_flag, dict) and entry_flag.get("content"):
                flags.append(entry_flag["content"])
        answers[entry["slug"]] = flags[0] if flags else None

        tags = [str(tag) for tag in (metadata.get("tags") or [])]
        card = {
            "slug": entry["slug"],
            "name": metadata.get("name") or entry["slug"],
            "category": metadata.get("category") or "Misc",
            "difficulty": difficulty_of(tags),
            "tags": [t for t in tags if t.lower() not in DIFFICULTY_LABELS],
            "quest": entry.get("quest", "Standalone"),
            "mode": entry.get("mode"),
            "demo": entry.get("demo"),
            "service": entry.get("service"),
            "service_url": entry.get("service_url"),
            "gallery": load_gallery(entry["gallery"]) if entry.get("gallery") else None,
            "description": (metadata.get("description") or "").strip(),
            "requirements": metadata.get("requirements") or [],
            "artifacts": copy_artifacts(entry["slug"], challenge_dir),
            "writeupHtml": markdown_to_html(read_writeup(challenge_dir)),
            "answer": flags[0] if flags else None,
            "path": entry["path"],
        }
        cards.append(card)
        print(f"  {entry['slug']:<32} {len(card['artifacts'])} artifact(s)")

    (DOCS / "index.html").write_text(build_catalog(cards), encoding="utf-8")
    build_pages(cards)

    index = [
        {key: value for key, value in card.items() if key not in {"writeupHtml", "answer", "gallery"}}
        for card in cards
    ]
    (DOCS / "data" / "challenges.json").write_text(
        json.dumps(index, indent=2) + "\n", encoding="utf-8"
    )
    (DOCS / "data" / "answers.json").write_text(
        json.dumps(answers, indent=2) + "\n", encoding="utf-8"
    )
    print(f"wrote {len(cards)} catalog cards and {len(cards)} challenge pages")


if __name__ == "__main__":
    main()

