#!/usr/bin/env python3
"""Build the GitHub Pages showcase in ``docs/``.

Inputs
------
``tools/site_manifest.yml``   presentation metadata (mode, quest, demo, service)
``challenges/*/*/challenge.yml``  the real ctfcli metadata (source of truth)
``challenges/*/*/README.md``      competitor-facing description
``challenges/*/*/solution/``      writeup, rendered as the Solution Walkthrough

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
    "download": "Download &amp; solve",
    "service": "Live service",
    "physical": "In-person / physical",
}

SERVICE_MODES = {"service-http", "service-tcp"}


def mode_group(mode: str) -> str:
    """Collapse the HTTP/TCP live-service variants into one UI category."""
    return "service" if mode in SERVICE_MODES else mode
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

# --------------------------------------------------------------------------- #
# Solution walkthroughs: turn each written solution into the same numbered,
# step-card presentation the in-browser demos use.
# --------------------------------------------------------------------------- #

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
_ORDERED_RE = re.compile(r"^(\s{0,1})(\d+)\.\s+(.*)$")
_BULLET_RE = re.compile(r"^\s*[-*+]\s+(.*)$")
_PRIMARY_SECTION_RE = re.compile(
    r"(solution|intend(ed)?\s+(solve|solution)|solving|walkthrough)", re.I)
_SKIP_SECTION_RE = re.compile(
    r"(script|reference|hint|notes?|regenerat|why |resource|competitor|delivery|"
    r"setup|deploy|printed|techniques|tags)", re.I)


def _split_sections(lines):
    sections = []
    current = {"level": 0, "title": None, "lines": []}
    for line in lines:
        match = _HEADING_RE.match(line)
        if match:
            sections.append(current)
            current = {"level": len(match.group(1)), "title": match.group(2).strip(), "lines": []}
        else:
            current["lines"].append(line)
    sections.append(current)
    return [s for s in sections if s["title"] or any(l.strip() for l in s["lines"])]


def _parse_blocks(lines):
    """Parse a small Markdown subset into renderable blocks."""
    blocks = []
    i = 0
    n = len(lines)
    while i < n:
        stripped = lines[i].strip()
        if not stripped:
            i += 1
            continue

        if stripped.startswith("```"):
            language = stripped[3:].strip().lower()
            i += 1
            code = []
            while i < n and not lines[i].strip().startswith("```"):
                code.append(lines[i].rstrip())
                i += 1
            i += 1
            blocks.append({
                "type": "math" if language in {"latex", "tex", "math"} else "code",
                "text": "\n".join(code),
            })
            continue

        # Display math delimited by \[ ... \] is emitted as LaTeX for MathJax.
        if stripped == r"\[":
            i += 1
            code = []
            while i < n and lines[i].strip() != r"\]":
                code.append(lines[i].rstrip())
                i += 1
            i += 1
            blocks.append({"type": "math", "text": "\n".join(code)})
            continue

        if _BULLET_RE.match(lines[i]):
            items = []
            while i < n and _BULLET_RE.match(lines[i]):
                text = _BULLET_RE.match(lines[i]).group(1).strip()
                i += 1
                while (i < n and lines[i].strip() and not _BULLET_RE.match(lines[i])
                       and not _HEADING_RE.match(lines[i])
                       and not lines[i].lstrip().startswith("```")
                       and lines[i].strip() != r"\["):
                    text += " " + lines[i].strip()
                    i += 1
                items.append(text)
            blocks.append({"type": "list", "items": items})
            continue

        para = [stripped]
        i += 1
        while (i < n and lines[i].strip() and not _BULLET_RE.match(lines[i])
               and not _HEADING_RE.match(lines[i])
               and not lines[i].lstrip().startswith("```")
               and lines[i].strip() != r"\["):
            para.append(lines[i].strip())
            i += 1
        blocks.append({"type": "para", "text": " ".join(para)})
    return blocks



def _parse_ordered_steps(lines):
    """Split content on top-level numbered items; attach everything after an item
    (paragraphs, nested bullets, code) to that step."""
    raw_steps = []
    current = None
    for line in lines:
        match = _ORDERED_RE.match(line)
        if match:
            if current is not None:
                raw_steps.append(current)
            current = [match.group(3)]
        elif current is not None:
            current.append(line)
    if current is not None:
        raw_steps.append(current)

    steps = []
    for raw in raw_steps:
        title = None
        if raw:
            bold = re.match(r"^\*\*(.+?)\*\*", raw[0].strip())
            if bold:
                rest = raw[0].strip()[bold.end():].strip()
                # Only promote bold text to a title when the remainder reads as a
                # new clause (empty, capitalised, a code span, punctuation).
                if not rest or not rest[0].islower():
                    title = bold.group(1).strip().rstrip(".")
                    raw = ([rest] if rest else []) + raw[1:]
        blocks = _parse_blocks(raw)
        if blocks or title:
            steps.append({"title": title, "blocks": blocks})
    return steps


def _render_blocks(blocks):
    out = []
    for block in blocks:
        if block["type"] == "code":
            out.append(f'<pre class="artifact">{esc(block["text"])}</pre>')
        elif block["type"] == "math":
            out.append(f'<div class="math-block">\\[{esc(block["text"])}\\]</div>')
        elif block["type"] == "list":
            items = "".join(f"<li>{inline_markdown(item)}</li>" for item in block["items"])
            out.append(f"<ul>{items}</ul>")
        else:
            out.append(f"<p>{inline_markdown(block['text'])}</p>")
    return "\n".join(out)


def _group_prose_steps(blocks):
    """For a prose-only solution, start a new step at each new paragraph."""
    steps = []
    current = {"title": None, "blocks": []}
    for block in blocks:
        if block["type"] == "para" and any(b["type"] == "para" for b in current["blocks"]):
            steps.append(current)
            current = {"title": None, "blocks": []}
        current["blocks"].append(block)
    if current["blocks"]:
        steps.append(current)
    return steps


def render_walkthrough(source: str, flag) -> str:
    """Render a written solution as a demo-styled, numbered walkthrough."""
    lines = (source or "").replace("\r\n", "\n").split("\n")
    sections = _split_sections(lines)

    primary = None
    for section in sections:
        title = section["title"] or ""
        if (section["level"] >= 2 and _PRIMARY_SECTION_RE.search(title)
                and not _SKIP_SECTION_RE.search(title)):
            primary = section
            break

    steps = []
    if primary is not None:
        steps = _parse_ordered_steps(primary["lines"])
        if not steps:
            blocks = _parse_blocks(primary["lines"])
            if blocks:
                steps = _group_prose_steps(blocks)
    if not steps:
        # Heading-structured writeups: each top-level section is a step.
        for section in sections:
            title = section["title"]
            if section["level"] != 2 or not title or _SKIP_SECTION_RE.search(title):
                continue
            blocks = _parse_blocks(section["lines"])
            if blocks:
                steps.append({"title": title, "blocks": blocks})

    if not steps:
        return ""

    parts = ['<div class="demo walkthrough">']
    parts.append('<p class="panel-note">The intended solution, broken down step by step, with the '
                 'reasoning and commands exactly as a solver would work through them.</p>')
    parts.append('<ol class="demo-steps">')
    for step in steps:
        parts.append('<li class="demo-step">')
        if step["title"]:
            parts.append(f'<h4>{inline_markdown(step["title"])}</h4>')
        parts.append(_render_blocks(step["blocks"]))
        parts.append("</li>")
    parts.append("</ol>")
    if flag:
        parts.append('<div class="demo-result">')
        parts.append('<p class="demo-result-label">Recovered flag: </p>')
        parts.append(f'<code class="demo-result-flag">{esc(flag)}</code>')
        parts.append('<p class="demo-result-note">This is the value the intended solution '
                     'produces.</p>')
        parts.append("</div>")
    parts.append("</div>")
    return "\n".join(parts)


def copy_artifacts(slug: str, challenge_dir: Path, declared_files=None):
    source = challenge_dir / "dist"
    target = DOCS / "dl" / slug
    if target.exists():
        shutil.rmtree(target)

    # Publish exactly the files the challenge declares in challenge.yml, so a
    # bundled archive (e.g. a zip of the shares) ships as one download instead
    # of every unpacked file.
    wanted = set()
    for item in declared_files or []:
        name = str(item).strip().replace("\\", "/").lstrip("./")
        if name.startswith("dist/"):
            name = name[len("dist/"):]
        if name:
            wanted.add(name)

    files = []
    if not source.is_dir():
        return files
    for path in sorted(source.rglob("*")):
        if not path.is_file() or path.name in {".gitkeep", ".DS_Store"}:
            continue
        relative = path.relative_to(source)
        rel = relative.as_posix()
        if wanted and rel not in wanted:
            continue
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, destination)
        files.append({
            "name": rel,
            "url": f"dl/{slug}/{rel}",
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
    {mode_chip}
    {extra_chips}
  </ul>

  <div class="hook">{description}</div>

  {artifacts_panel}
  {service_panel}
  {physical_panel}
  {gallery_panel}
  {flag_panel}
  {walkthrough_panel}

  <nav class="pager">{pager}</nav>
</main>
<script src="{root}assets/app.js"></script>
<script src="{root}assets/demos.js"></script>
<script src="{root}assets/mathjax-config.js"></script>
<script defer src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"></script>
"""


def chips_for(card):
    chips = []
    for tag in card["tags"]:
        chips.append(f'<li class="chip tag">{esc(tag)}</li>')
    if card["requirements"]:
        req = ", ".join(esc(r) for r in card["requirements"])
        chips.append(f'<li class="chip req">requires {req}</li>')
    return "\n    ".join(chips)


def mode_chip(card):
    """Mode badge for the card/page, suppressed for in-browser walkthroughs.

    Every challenge now carries a Solution Walkthrough, so there is no separate
    browser badge to call out.
    """
    if card["mode"] == "browser-demo":
        return ""
    group = mode_group(card["mode"])
    label = MODE_LABELS.get(group, "Challenge")
    return f'<li class="chip mode-{esc(group)}">{label}</li>'


def artifacts_panel(card, root):
    if not card["artifacts"]:
        return ""
    items = "\n".join(
        f'<li><a href="{root}{esc(a["url"])}">{esc(a["name"])}</a>'
        f'<span class="size">{esc(a["size"])}</span></li>'
        for a in card["artifacts"]
    )
    note = ""
    if card.get("artifacts_note"):
        note = f'\n    <p class="panel-note">{esc(card["artifacts_note"])}</p>'
    return f"""
  <section class="panel">
    <h2>Files provided</h2>{note}
    <ul class="downloads">{items}</ul>
  </section>"""


def walkthrough_body(card):
    """Inner content for the Solution Walkthrough card."""
    if card["mode"] == "browser-demo" and card.get("demo"):
        config = {
            "demo": card["demo"],
            "artifacts": {a["name"]: "../../" + a["url"] for a in card["artifacts"]},
        }
        return f"""<p class="panel-note">A guided walkthrough of the intended solution: the real
    artifact is processed by JavaScript in this page and every intermediate value is rendered
    step by step. It runs entirely in your browser, and the recovered flag is shown as the
    conclusion of the computation.</p>
    <div class="demo" data-demo="{esc(card['demo'])}">
      <script type="application/json" class="demo-config">{json.dumps(config)}</script>
    </div>"""

    if card.get("walkthroughHtml"):
        return card["walkthroughHtml"]

    if card["writeupHtml"]:
        return f'<div class="writeup-body">{card["writeupHtml"]}</div>'

    return ""


def flag_panel(card):
    """A place for the viewer to try the challenge and check their flag."""
    if not card.get("answer"):
        return ""
    return f"""
  <section class="panel flag-panel">
    <h2>Submit the flag</h2>
    <p class="panel-note">Try the challenge yourself, then check your recovered flag here.</p>
    <form class="flag-form" data-slug="{esc(card['slug'])}" data-answer-url="../../data/answers.json" novalidate>
      <input type="text" name="flag" placeholder="flag{{...}}" autocomplete="off" spellcheck="false" aria-label="Flag">
      <button type="submit" class="button">Submit flag</button>
    </form>
    <p class="flag-status" role="status"></p>
  </section>"""


def walkthrough_panel(card):
    """One collapsible, gated Solution Walkthrough section on every challenge page.

    The card stays closed by default; if the viewer has not submitted the correct
    flag, the front-end asks them to confirm before revealing the solution.
    """
    body = walkthrough_body(card)
    if not body:
        return ""
    return f"""
  <details class="panel walkthrough-gate" data-slug="{esc(card['slug'])}">
    <summary>
      <span class="wt-heading">Solution Walkthrough</span>
      <span class="wt-badge">spoilers</span>
      <span class="wt-chevron" aria-hidden="true"></span>
    </summary>
    <div class="walkthrough-inner">{body}</div>
  </details>"""


def service_panel(card):
    """Publish only how to reach a live service, never its build/deploy steps.

    The service source, Dockerfile and compose files stay in the repository; this
    panel is limited to the connection information a player needs.
    """
    if not card["mode"].startswith("service"):
        return ""
    info = (card.get("connection_info") or "").strip()

    if card["mode"] == "service-tcp":
        host = card.get("service_host")
        if not host and card.get("service_url"):
            host = re.sub(r"^[a-z]+://", "", card["service_url"]).rstrip("/")
        ip = card.get("service_ip")
        port = card.get("port")

        if host or ip:
            primary = host or ip
            lines = [f"nc {primary} {port}" if port else f"nc {primary} <port>"]
            if host and ip and port:
                lines.append("# or by IPv4")
                lines.append(f"nc {ip} {port}")
            details = []
            if host:
                details.append(("Host", host))
            if ip:
                details.append(("IPv4", ip))
            if port:
                details.append(("Port", str(port)))
            rows = "".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in details)
            return f"""
  <section class="panel">
    <h2>Connection information</h2>
    <p class="panel-note">The relay is live over raw TCP. Connect with:</p>
    <pre class="code">{esc(chr(10).join(lines))}</pre>
    <dl class="connection-info">{rows}</dl>
  </section>"""

        # Not deployed: show the connection string only, never build/deploy steps.
        command = info.replace("{host}", "<host>").replace(
            "{port}", str(port) if port else "<port>") or "nc <host> <port>"
        return f"""
  <section class="panel">
    <h2>Connection information</h2>
    <p class="panel-note">This raw TCP service is not currently deployed. Its connection
    information is:</p>
    <pre class="code">{esc(command)}</pre>
  </section>"""

    if card.get("service_url"):
        url = card["service_url"]
        return f"""
  <section class="panel">
    <h2>Connection information</h2>
    <p class="panel-note">The challenge service is live. Reach it at:</p>
    <p class="live"><a class="button" href="{esc(url)}" target="_blank" rel="noopener">{esc(url)}</a></p>
  </section>"""

    # Not deployed HTTP service: show the connection string only.
    port = card.get("port")
    command = info.replace("{host}", "<host>").replace(
        "{port}", str(port) if port else "<port>") or "http://<host>:<port>"
    return f"""
  <section class="panel">
    <h2>Connection information</h2>
    <p class="panel-note">This HTTP service is not currently deployed. Its connection
    information is:</p>
    <pre class="code">{esc(command)}</pre>
  </section>"""


def physical_panel(card):
    if card["mode"] != "physical":
        return ""
    info = card.get("physical") or {}
    title = info.get("title")
    lede = info.get("lede")
    points = info.get("points") or []
    footer = info.get("footer")

    if not (title or lede or points):
        # Generic fallback for a physical challenge with no tailored copy.
        lede = ("Played in person at the venue with physical props handed out by game "
                "masters. There is no online instance, so the panel below covers the "
                "design and the solve.")

    block = ['  <section class="panel physical-panel">', "    <h2>In-person challenge</h2>"]
    if title:
        block.append(f'    <p class="physical-kicker">{esc(title)}</p>')
    if lede:
        block.append(f'    <p class="physical-lede">{esc(lede)}</p>')
    if points:
        items = "".join(f"<li>{esc(point)}</li>" for point in points)
        block.append(f'    <ul class="physical-points">{items}</ul>')
    if footer:
        block.append(f'    <p class="physical-foot">{esc(footer)}</p>')
    block.append("  </section>")
    return "\n".join(block)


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
                    title=f'{card["name"]} · RazorHack 2026',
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
                    mode_label=MODE_LABELS.get(mode_group(card["mode"]), "Challenge"),
                    mode_chip=mode_chip(card),
                    extra_chips=chips_for(card),
                    description=description_html,
                    artifacts_panel=artifacts_panel(card, "../../"),
                    service_panel=service_panel(card),
                    physical_panel=physical_panel(card),
                    gallery_panel=gallery_panel(card, "../../"),
                    flag_panel=flag_panel(card),
                    walkthrough_panel=walkthrough_panel(card),
                    pager=pager_html,
                )
                + PAGE_FOOT
            )

            destination = DOCS / "c" / card["slug"] / "index.html"
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(page, encoding="utf-8")




CATALOG_CARD = """
      <article class="card" data-mode="{mode}" data-difficulty="{difficulty}" data-name="{name_lower}">
        <header>
          <h3><a class="card-link" href="c/{slug}/index.html">{name}</a></h3>
          <ul class="chips small">
            <li class="chip">{category}</li>
            <li class="chip diff-{difficulty}">{difficulty_label}</li>
            {mode_chip}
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
    # affordance only, so there is no second focus stop duplicating the title link.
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
                mode=esc(mode_group(card["mode"])),
                mode_label=MODE_LABELS.get(mode_group(card["mode"]), "Challenge"),
                mode_chip=mode_chip(card),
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

    counts = {}
    for card in cards:
        group = mode_group(card["mode"])
        counts[group] = counts.get(group, 0) + 1
    stats = " &middot; ".join(
        f'<strong>{counts[group]}</strong> {MODE_LABELS[group].replace("&amp;", "&")}'
        for group in ("download", "service", "physical")
        if counts.get(group)
    )

    return (
        PAGE_HEAD.format(
            title="RazorHack 2026 · Lt. Niko Copernicus (James Mathis) challenge portfolio",
            description="15 CTF challenges built and run for RazorHack 2026 at the University of Arkansas.",
            root="./",
        )
        + f"""
<main class="catalog">
  <section class="hero">
    <p class="eyebrow">RazorHack 2026 &middot; University of Arkansas &middot; Nov 6&ndash;8</p>
    <h1>Lt. Niko Copernicus <span class="alias">(James Mathis)</span><br><span>15 CTF challenges</span></h1>
    <p class="lede">
      I designed, debugged, and administered these challenges for RazorHack 2026 inside the
      <em>Lost in Space / RazerPowerCo</em> story arc. They range from a 7-bit parity puzzle
      to a 63-share threshold scheme hidden in PNGs, an RSA keygen with a deliberately tiny
      private exponent, and DSP captures that have to be read out of crystal resonances.
    </p>
    <p class="lede">{stats}</p>
    <p class="lede muted">
      Every challenge now ships a step-by-step solution walkthrough. Five run the real
      solver live in your browser, and the rest walk through the intended solve. The four
      Flask services deploy from this repo with one Render blueprint. Two were physical,
      in-person puzzles.
    </p>
  </section>

  <section class="filters" id="challenges">
    <label>Filter
      <select id="mode-filter">
        <option value="all">All modes</option>
        <option value="download">Download &amp; solve</option>
        <option value="service">Live service</option>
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
        writeup_source = read_writeup(challenge_dir)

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
            "service_host": entry.get("service_host"),
            "service_ip": entry.get("service_ip"),
            "connection_info": metadata.get("connection_info"),
            "port": entry.get("port"),
            "physical": entry.get("physical"),
            "gallery": load_gallery(entry["gallery"]) if entry.get("gallery") else None,
            "description": (metadata.get("description") or "").strip(),
            "requirements": metadata.get("requirements") or [],
            "artifacts": copy_artifacts(entry["slug"], challenge_dir, metadata.get("files") or []),
            "artifacts_note": entry.get("artifacts_note"),
            "writeupHtml": markdown_to_html(writeup_source),
            "walkthroughHtml": render_walkthrough(writeup_source, flags[0] if flags else None),
            "answer": flags[0] if flags else None,
            "path": entry["path"],
        }
        cards.append(card)
        print(f"  {entry['slug']:<32} {len(card['artifacts'])} artifact(s)")

    (DOCS / "index.html").write_text(build_catalog(cards), encoding="utf-8")
    build_pages(cards)

    index = [
        {key: value for key, value in card.items()
         if key not in {"writeupHtml", "walkthroughHtml", "answer", "gallery"}}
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

