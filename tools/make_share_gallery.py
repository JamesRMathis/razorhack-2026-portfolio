#!/usr/bin/env python3
"""Build the "Are We There Yet?" photo gallery for the showcase site.

The GM photographed each of the five wall-mounted share cards during setup. This
script turns that archive into web-sized JPEGs plus the gallery data the site
builder consumes:

    challenges/cryptography/are-we-there-yet/src/share_location_pics.zip
        -> docs/assets/shares/share-NN-800.jpg   (grid)
        -> docs/assets/shares/share-NN-1200.jpg  (lightbox)
        -> tools/share_gallery.yml               (captions + share values)

The share values are *not* retyped: they are read from ``src/shares.txt``, which
is the source of truth, so the hex on the site cannot drift from the challenge.

Run from the repository root:

    python3 tools/make_share_gallery.py
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import yaml
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CHALLENGE = ROOT / "challenges" / "cryptography" / "are-we-there-yet"
ARCHIVE = CHALLENGE / "src" / "share_location_pics.zip"
SHARES = CHALLENGE / "src" / "shares.txt"
OUT_DIR = ROOT / "docs" / "assets" / "shares"
OUT_YAML = ROOT / "tools" / "share_gallery.yml"

SMALL_WIDTH = 800
LARGE_WIDTH = 1200
QUALITY = 82

# Curated copy, in the order the GM walked the venue: 08 -> 07 -> 06 -> 03 -> 01.
# `source` is the file name inside the zip; `taken` is the capture time (UTC).
PHOTOS = [
    {
        "share": 8,
        "source": "PXL_20261107_131137884.MP.jpg",
        "taken": "13:11:37",
        "title": "Share 8 — conference room, seen through the glass wall",
        "placement": "Panelled wall inside a glass-fronted meeting room",
        "caption": (
            "Taped to the whiteboard wall of a glass-fronted meeting room, with the "
            "RazorHack deck map posted above it. Photographed from the corridor, so the "
            "card is readable from outside the room and nobody has to open a door."
        ),
    },
    {
        "share": 7,
        "source": "PXL_20261107_131335336.MP.jpg",
        "taken": "13:13:35",
        "title": "Share 7 — the lounge window",
        "placement": "Interior window, beside a beaded curtain",
        "caption": (
            "Backed onto a courtyard window with the campus heating plant steaming away "
            "outside. The card sits at eye level on the interior face of the glass, clear "
            "of the heating vent and the beaded curtain."
        ),
    },
    {
        "share": 6,
        "source": "PXL_20261107_131451677.MP.jpg",
        "taken": "13:14:51",
        "title": "Share 6 — the ground-floor door",
        "placement": "Exterior glass door by the sidewalk",
        "caption": (
            "On a ground-level glass door facing the sidewalk and the road. Visible from "
            "outside without entering, which was the point: reachable, obvious and "
            "unmovable, all at once."
        ),
    },
    {
        "share": 3,
        "source": "PXL_20261107_131609773.MP.jpg",
        "taken": "13:16:09",
        "title": "Share 3 — the stairwell landing",
        "placement": "Window at an open stair landing",
        "caption": (
            "Mid-flight in an open stairwell, framed by a purple streamer left over from "
            "the venue's event dressing. A dead-end hallway in the photo but a busy "
            "crossing at the time, which is why it survived the whole weekend."
        ),
    },
    {
        "share": 1,
        "source": "PXL_20261107_131627356.MP.jpg",
        "taken": "13:16:27",
        "title": "Share 1 — the vending machine",
        "placement": "Taped to the front glass of a vending machine",
        "caption": (
            "The last of the five: taped to the glass of a Coca-Cola vending machine in a "
            "tiled hallway. Every player who wanted a drink walked straight past it. This "
            "one produced the most 'is this actually part of the CTF?' messages of the "
            "event."
        ),
    },
]

STATS = [
    {"value": "9", "label": "shares cut"},
    {"value": "5", "label": "needed to reconstruct"},
    {"value": "256", "label": "bit prime field"},
    {"value": "126", "label": "valid 5-of-9 subsets"},
    {"value": "4:50", "label": "minutes to photograph all five"},
]

LEDE = (
    "Nine shares, any five of them enough. Four went out through other challenge "
    "surfaces — a crew member, a flyer, the website, another crew member — and five were "
    "taped to walls and windows around the venue. These are those five, in the order the "
    "game master walked the building on the morning of day two."
)



OUTRO = (
    "The printed card never carried the value. Each one shows only the public share "
    "index, the threshold, the modulus and a QR code; the actual (x, y) point lives on an "
    "NTAG213 tag written behind the dashed circle. The values listed here come straight "
    "from src/shares.txt, the same table the reference solver reads, so the pictures and "
    "the challenge cannot disagree."
)


def read_shares() -> dict[int, int]:
    """Return {share index: value} from the challenge's source-of-truth table."""
    values: dict[int, int] = {}
    for line in SHARES.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        index, _, raw = line.partition(",")
        values[int(index)] = int(raw.strip(), 16)
    return values


def resized(image: Image.Image, width: int) -> Image.Image:
    height = round(image.height * width / image.width)
    return image.resize((width, height), Image.LANCZOS)


def main() -> None:
    shares = read_shares()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(ARCHIVE) as archive:
        available = set(archive.namelist())
        photos = []
        for entry in PHOTOS:
            if entry["source"] not in available:
                raise SystemExit(f"missing {entry['source']} in {ARCHIVE.name}")
            if entry["share"] not in shares:
                raise SystemExit(f"share {entry['share']} missing from {SHARES.name}")

            with archive.open(entry["source"]) as handle:
                original = Image.open(io.BytesIO(handle.read())).convert("RGB")

            slug = f"share-{entry['share']:02d}"
            small = resized(original, SMALL_WIDTH)
            large = resized(original, LARGE_WIDTH)
            # Re-encoding drops the camera EXIF block, so no capture metadata or
            # device fingerprint ships with the portfolio images.
            small.save(OUT_DIR / f"{slug}-{SMALL_WIDTH}.jpg",
                       "JPEG", quality=QUALITY, optimize=True, progressive=True)
            large.save(OUT_DIR / f"{slug}-{LARGE_WIDTH}.jpg",
                       "JPEG", quality=QUALITY, optimize=True, progressive=True)

            photos.append({
                "slug": slug,
                "share": entry["share"],
                "taken": entry["taken"],
                "title": entry["title"],
                "placement": entry["placement"],
                "caption": entry["caption"],
                "value": hex(shares[entry["share"]]),
                "width": small.width,
                "height": small.height,
                "full_width": large.width,
                "full_height": large.height,
            })
            print(f"  {slug}  {small.width}x{small.height} / "
                  f"{large.width}x{large.height}  from {entry['source']}")

    header = (
        "# Generated by tools/make_share_gallery.py — do not hand-edit.\n"
        "# Source photos: challenges/cryptography/are-we-there-yet/src/share_location_pics.zip\n"
        "# Share values:  challenges/cryptography/are-we-there-yet/src/shares.txt\n"
    )
    body = yaml.safe_dump(
        {
            "title": "The five wall shares, as hidden on site",
            "lede": LEDE,
            "stats": STATS,
            "photos": photos,
            "outro": OUTRO,
        },
        sort_keys=False,
        allow_unicode=True,
        width=100,
    )
    OUT_YAML.write_text(header + body, encoding="utf-8")
    print(f"wrote {len(photos)} photos and {OUT_YAML.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
