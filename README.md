# razorhack-2026-portfolio

A pruned, publishable fork of the RazorHack 2026 challenge repository containing the
**15 challenges authored by `Lt. Niko Copernicus` (James Mathis)**, the ones I designed,
debugged, and administered for RazorHack 2026 at the University of Arkansas.

RazorHack 2026 is over, so this fork publishes the instances in full: real
`challenge.yml` flags, real `dist/` artifacts and the reference writeups.

## What is in here

```
challenges/     the 15 challenges, exactly as they ran upstream
                  README.md      competitor-facing description
                  challenge.yml  ctfcli metadata (flag lives here)
                  src/           generator / service source
                  dist/          the files competitors downloaded
                  solution/      the writeup and solve script
docs/           the GitHub Pages site (see below)
tools/          manifest + generator for the site, and the fork checker
render.yaml     Render blueprint for the four Flask services
```

## Publish the showcase site (GitHub Pages)

The site is already generated and committed under `docs/`.

1. Push this repository to GitHub.
2. **Settings → Pages → Build and deployment**
   * Source: *Deploy from a branch*
   * Branch: `main`, folder: **`/docs`**
3. Wait for the Pages build; the site is served at
   `https://jamesrmathis.github.io/razorhack-2026-portfolio/`.

`docs/.nojekyll` is included so no Jekyll processing is needed, so the folder is plain
HTML/CSS/JS.

### Rebuilding the site

`docs/` is generated from the challenges, so re-run this after editing any
`challenge.yml`, adding artifacts, or changing `tools/site_manifest.yml`:

```bash
pip install pyyaml
python3 tools/build_site.py
python3 tools/check_fork.py      # sanity-checks the result
```

That refreshes:

* `docs/index.html`: the catalog (arcs, quests, filters)
* `docs/c/<slug>/index.html`: one shareable page per challenge
* `docs/dl/<slug>/…`: copies of each challenge's `dist/`
* `docs/data/challenges.json`, `docs/data/answers.json`

The physical *Are We There Yet?* page also carries a photo gallery of the five wall
shares, plus one printed share card (`share-01.pdf`) as an example of the physical prop.
The photos and their captions are generated separately, because the source photographs
live in a 32 MB GM archive that is not committed:

```bash
python3 tools/make_share_gallery.py   # zip + shares.txt -> docs/assets/shares/ + tools/share_gallery.yml
python3 tools/build_site.py
```

The generator renders the card preview with poppler's `pdftoppm`
(`sudo apt install poppler-utils`).

Five challenges run a **real solver in the browser** (Hamming(7,4), GF(257) erasure
decoding, Wiener's attack, FFT peak finding, sum-of-sines channel decoding) against the
actual artifact with no backend involved. Each one prints its working as numbered steps
(parity syndromes, the Vandermonde system, continued-fraction convergents, the FFT peak
table, the channel amplitude table) and derives the flag from that run; nothing checks
input against a stored answer.

`node tools/check_demos.js` re-runs all five solvers against the shipped artifacts in a
small DOM shim and asserts that they recover the expected flags, that each page renders
its step list, and that the built pages carry no stored answer.

## Deploy the live services (Render)

Four challenges are HTTP services; `render.yaml` deploys them:

1. Render Dashboard → **New + → Blueprint** → select this repository.
2. Render builds each Dockerfile. When prompted, set `FLAG` for each service
   (any value you like; the showcase check accepts whatever you configure).
3. Copy the resulting `https://…onrender.com` URLs into `tools/site_manifest.yml`
   as `service_url:` on each instance, then rebuild the site.

Notes:

* `plan: free` spins down when idle; use `starter` for always-on.
* `Ticket #1024` reads `FLAG` and `PORT` from the environment, so it works unchanged
  in Docker and on Render.

## Deploy the TCP relay (Fly.io)

**Swarm Key Shuffle** cannot run on Render: it is a line-oriented raw TCP service and
Render web services are HTTP-only. It ships a `fly.toml`, and Fly is the only mainstream
PaaS that hands you an arbitrary TCP port.

```bash
cd "challenges/cryptography/Swarm-Key-Shuffle"
fly auth login                            # once per machine
fly launch --copy-config --no-deploy     # uses the committed fly.toml
fly secrets set FLAG='flag{shuffle_off_this_mortal_lattice}'   # never commit the flag to fly.toml
fly ips allocate-v4                       # raw `nc` needs a dedicated IPv4
fly deploy

# players:
nc razorhack-swarm-key-shuffle.fly.dev 31337
```

`app = "razorhack-swarm-key-shuffle"` must be globally unique on Fly. If `fly launch`
says the name is taken, change that one line (and the hostname players connect to).

Cost and port options (all verified against Fly's docs):

| Setup | Cost | Player command |
|---|---|---|
| dedicated IPv4 + raw port | ~$2.19/mo machine + $2/mo IPv4 | `nc host 31337` |
| shared IPv4 + `handlers = ["tls"]` | ~$2.19/mo machine, IPv4 free | `openssl s_client -quiet -connect host:31337` |
| IPv6 only | ~$2.19/mo machine | `nc <app>.fly.dev 31337` (v6 clients only) |

Fly's free **shared** IPv4 only routes non-80/443 ports when a TLS handler is
configured, which is why plain `nc` needs the $2 dedicated address. The TLS variant is
commented at the bottom of `fly.toml`. The relay keeps live sessions in memory, so the
config keeps one machine warm (`auto_stop_machines = false`).

If you would rather not pay for an IPv4, **Railway**'s "TCP Proxy" feature also exposes a
raw `host:port` (Hobby plan, $5/mo), and **Koyeb** offers TCP endpoints too. Both are
more expensive or more limited than the Fly + dedicated IPv4 combination for a
single long-lived relay. A Cloudflare Tunnel from a home machine is free but requires
players to run `cloudflared access tcp`, which is a poor experience for a CTF.


## Local play

Every service challenge still runs exactly as it did at the event:

```bash
cd "challenges/misc/Culture Shock - Patient Zero"
docker compose up --build
```

The `browser-demo` challenges need nothing but a static file server:

```bash
python3 -m http.server -d docs 8000
```

## Layout of the site

| Mode | Count | Examples |
|---|---|---|
| `browser-demo` | 5 | Singularity Upset, Recalculating…, Droning On, WaveCode 1/2 |
| `download` | 3 | Wear Your Sunscreen, Course Correction, WaveCode 3 |
| `service-http` | 4 | Ticket #1024, Culture Shock ×3 |
| `service-tcp` | 1 | Swarm Key Shuffle |
| `physical` | 2 | Too Many Astronauts, Are We There Yet? |

## Credits

Challenges, generators, services and writeups by **James Mathis** (`Lt. Niko Copernicus`).
Story arc *Lost in Space / RazerPowerCo*, RazorHack 2026, University of Arkansas.
