#!/bin/sh
# Rebuilds the app icons and social card from the official logo in public/brand.
# Needs rsvg-convert (brew install librsvg). Run from mappedin-pwa: sh scripts/make-brand-icons.sh
set -eu
cd "$(dirname "$0")/../public"
ORANGE='#e07932'
MARK_PATHS=$(sed -E 's/.*<g fill="[^"]*">(.*)<\/g>.*/\1/' brand/fplaces-mark-white.svg)
LOGO_PATHS=$(sed -E 's/.*<g fill="[^"]*">(.*)<\/g>.*/\1/' brand/fplaces-logo-horizontal-white.svg)

# White mark on an orange square. $1 size, $2 mark height as a share of the size,
# $3 corner radius as a share of the size (0 = full bleed, for icons the OS masks).
tile() {
  awk -v s="$1" -v h="$2" -v r="$3" -v orange="$ORANGE" -v paths="$MARK_PATHS" 'BEGIN {
    k = (s * h) / 216; w = 151.86 * k;
    printf "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 %d %d\">", s, s;
    printf "<rect width=\"%d\" height=\"%d\" rx=\"%.2f\" fill=\"%s\"/>", s, s, s * r, orange;
    printf "<g fill=\"#ffffff\" transform=\"translate(%.3f %.3f) scale(%.5f)\">%s</g></svg>\n", (s - w) / 2, (s - s * h) / 2, k, paths;
  }'
}

tile 64 0.62 0.22 > favicon.svg                                   # Browser tab (rounded tile).
tile 512 0.5 0 | rsvg-convert -w 192 -h 192 -o pwa-192.png        # Android / install.
tile 512 0.5 0 | rsvg-convert -w 512 -h 512 -o pwa-512.png
tile 512 0.38 0 | rsvg-convert -w 512 -h 512 -o pwa-maskable-512.png   # Inside the 80% safe circle.
tile 512 0.5 0 | rsvg-convert -w 180 -h 180 -o apple-touch-icon.png    # iOS rounds the corners itself.

# Social share card: white horizontal logo centred on brand orange.
awk -v orange="$ORANGE" -v paths="$LOGO_PATHS" 'BEGIN {
  W = 1200; H = 630; w = 640; k = w / 840.33; h = 216.78 * k;
  printf "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 %d %d\"><rect width=\"%d\" height=\"%d\" fill=\"%s\"/>", W, H, W, H, orange;
  printf "<g fill=\"#ffffff\" transform=\"translate(%.3f %.3f) scale(%.5f)\">%s</g></svg>\n", (W - w) / 2, (H - h) / 2, k, paths;
}' | rsvg-convert -w 1200 -h 630 -o brand/fplaces-social-card.png
echo "Brand icons written."
