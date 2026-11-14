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
