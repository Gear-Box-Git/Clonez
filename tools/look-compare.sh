#!/bin/sh
# Our pictures beside the concept pictures, after look-shot.ts: sh tools/look-compare.sh hero lock
cd "$(dirname "$0")/../.shots" && for n in "$@"; do montage "look-$n.jpg" "../docs/concept/$n.jpg" -tile 2x1 -geometry 900x506+2+2 "look-cmp-$n.jpg"; done
