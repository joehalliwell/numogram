seed := "0"
out := "out"

# List recipes
default:
    @just --list

# Run the test suite
test:
    uv run pytest -q

# Single frame at loop phase t (0..1) for design checks
still t="0.1" width="2560" height="1440":
    mkdir -p {{out}}
    uv run python -m numogram still --t {{t}} --width {{width}} --height {{height}} --seed {{seed}} --out {{out}}/still-{{t}}.png

# Quick low-res loop
preview:
    mkdir -p {{out}}
    uv run python -m numogram render --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/preview.mp4

# Full-res wallpaper loop (1440p30, 90 s)
render width="2560" height="1440":
    mkdir -p {{out}}
    uv run python -m numogram render --width {{width}} --height {{height}} --seed {{seed}} --out {{out}}/numogram-{{height}}p-{{seed}}.mp4

# Play a rendered loop on repeat to eyeball the seam
play file=(out / "preview.mp4"):
    ffplay -loglevel error -loop 0 {{file}}

# Copy the rendered loop to a stable path for the wallpaper player (atomic replace)
install-wallpaper height="1440":
    mkdir -p ~/Videos
    cp {{out}}/numogram-{{height}}p-{{seed}}.mp4 ~/Videos/.numogram.mp4.tmp
    mv -f ~/Videos/.numogram.mp4.tmp ~/Videos/numogram.mp4
    @echo "Wallpaper video at ~/Videos/numogram.mp4 (point Hanabi's video path here)"

# 3D orbit sketch: stills at four points round the orbit, per palette
orbit-stills palette="amber":
    mkdir -p {{out}}
    for t in 0.0 0.25 0.5 0.75; do uv run python -m numogram still --scene orbit --palette {{palette}} --t $t --seed {{seed}} --out {{out}}/orbit-{{palette}}-$t.png; done

# 3D orbit low-res preview loop
orbit-preview palette="amber":
    mkdir -p {{out}}
    uv run python -m numogram render --scene orbit --palette {{palette}} --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/orbit-{{palette}}-preview.mp4

# Recursive zoom: stills across one descent (rest, early, mid, late)
zoom-stills:
    mkdir -p {{out}}
    for t in 0.05 0.17 0.24 0.31; do uv run python -m numogram still --scene zoom --t $t --seed {{seed}} --out {{out}}/zoom-$t.png; done

# Recursive zoom low-res preview loop
zoom-preview:
    mkdir -p {{out}}
    uv run python -m numogram render --scene zoom --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/zoom-preview.mp4

# Bloom: stills at a few phases
bloom-stills:
    mkdir -p {{out}}
    for t in 0.1 0.4 0.7; do uv run python -m numogram still --scene bloom --t $t --seed {{seed}} --out {{out}}/bloom-$t.png; done

# Bloom low-res preview loop
bloom-preview:
    mkdir -p {{out}}
    uv run python -m numogram render --scene bloom --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/bloom-preview.mp4

# Bloom with the dither finish: stills and preview
dither-stills:
    mkdir -p {{out}}
    for t in 0.05 0.2 0.28; do uv run python -m numogram still --scene bloom --finish dither --t $t --seed {{seed}} --out {{out}}/dither-$t.png; done

dither-preview:
    mkdir -p {{out}}
    uv run python -m numogram render --scene bloom --finish dither --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/dither-preview.mp4

# Bloom with the particle-swarm finish: stills and preview
swarm-stills transport="tracked-curved":
    mkdir -p {{out}}
    for t in 0.05 0.2 0.28; do uv run python -m numogram still --scene bloom --finish swarm --transport {{transport}} --t $t --seed {{seed}} --out {{out}}/swarm-{{transport}}-$t.png; done

swarm-preview transport="tracked-curved":
    mkdir -p {{out}}
    uv run python -m numogram render --scene bloom --finish swarm --transport {{transport}} --width 960 --height 540 --fps 15 --seed {{seed}} --out {{out}}/swarm-{{transport}}-preview.mp4

# The movie: bloom + dive + swarm finish, full resolution, 4:4:4 (crisp overlay)
movie width="2560" height="1440":
    mkdir -p {{out}}
    uv run python -m numogram render --scene bloom --finish swarm --width {{width}} --height {{height}} --fps 30 --seed {{seed}} --out {{out}}/numogram-swarm-{{height}}p-{{seed}}.mp4

# Short swarm clip from mid-loop for A/B by eye (simulates 3 s of run-up; no loop closure)
clip start="34" transport="tracked-curved" frames="60":
    mkdir -p {{out}}
    uv run python -m numogram render --scene bloom --finish swarm --transport {{transport}} --start {{start}} --frames {{frames}} --width 960 --height 540 --seed {{seed}} --out {{out}}/clip{{start}}-{{transport}}.mp4
