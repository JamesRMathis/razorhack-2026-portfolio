# razorhack-2026-portfolio

A pruned, publishable fork of the RazorHack 2026 challenge repository containing the
**15 challenges authored by `Lt. Niko Copernicus` (James Mathis)** — the ones I wrote,
built and game-mastered for RazorHack 2026 at the University of Arkansas.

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
   `https://<user>.github.io/<repo>/`.

`docs/.nojekyll` is included so no Jekyll processing is needed — the folder is plain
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

* `docs/index.html` — the catalog (arcs, quests, filters)
* `docs/c/<slug>/index.html` — one shareable page per challenge
* `docs/dl/<slug>/…` — copies of each challenge's `dist/`
* `docs/data/challenges.json`, `docs/data/answers.json`

Five challenges have a **real solver in the browser** (Hamming(7,4), GF(257) erasure
decoding, Wiener's attack, FFT peak finding, sum-of-sines channel decoding) running
against the actual artifact — no backend involved.

## Deploy the live services (Render)

Four challenges are HTTP services; `render.yaml` deploys them:

1. Render Dashboard → **New + → Blueprint** → select this repository.
2. Render builds each Dockerfile. When prompted, set `FLAG` for each service
   (any value you like — the showcase check accepts whatever you configure).
3. Copy the resulting `https://…onrender.com` URLs into `tools/site_manifest.yml`
   as `service_url:` on each instance, then rebuild the site.

Notes:

* `plan: free` spins down when idle; use `starter` for always-on.
* **Swarm Key Shuffle cannot run on Render** — it is a raw-TCP relay and Render web
  services are HTTP-only. It keeps its `docker-compose.yml` for local play.
* `Ticket #1024` reads `FLAG` and `PORT` from the environment, so it works unchanged
  in Docker and on Render.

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
