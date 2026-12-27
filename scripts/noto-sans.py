"""Makes the two files of assets/fonts/noto-sans, by hand, when the font changes.

    pip install fonttools brotli
    python3 scripts/noto-sans.py <folder> assets/fonts/noto-sans

<folder> holds NotoSans.ttf and NotoSans-Italic.ttf, the variable files of
github.com/google/fonts (ofl/notosans), renamed. Kept of them: the width 90, the
weights 400 to 700, and Latin, Greek and Cyrillic, without hints. The spaces are wider.
"""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

RANGES = [
    (0x20, 0x7E), (0xA0, 0x52F), (0x1D00, 0x1DBF), (0x1E00, 0x1FFF), (0x2000, 0x22FF), (0x2460, 0x24FF),
    (0x25A0, 0x25FF), (0x2C60, 0x2C7F), (0xA720, 0xA7FF), (0xFB00, 0xFB06), (0xFEFF, 0xFEFF), (0xFFFD, 0xFFFD),
]
FEATURES = "kern mark mkmk ccmp locl liga calt tnum pnum case frac sups subs ordn".split()

source, target = map(Path, sys.argv[1:3])
for name, made in (("NotoSans", "NotoSans-Narrow"), ("NotoSans-Italic", "NotoSans-NarrowItalic")):
    font = TTFont(source / f"{name}.ttf")
    options = subset.Options(layout_features=FEATURES, hinting=False, name_IDs=["*"], notdef_outline=True)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[code for first, last in RANGES for code in range(first, last + 1)])
    subsetter.subset(font)
    # Read again: the instancer fails on a font that was just subset.
    font.save(target / f"{made}.ttf")
    font = TTFont(target / f"{made}.ttf")
    instancer.instantiateVariableFont(font, {"wdth": 90, "wght": (400, 700)}, inplace=True)
    # Narrowed with the letters, the spaces are too thin for small text: words ran together at 14px.
    names = {font.getBestCmap()[code] for code in (0x20, 0xA0, 0x202F)}
    for space in names:
        width, bearing = font["hmtx"][space]
        font["hmtx"][space] = (width + 36, bearing)
    font.flavor = "woff2"
    font.save(target / f"{made}.woff2")
    (target / f"{made}.ttf").unlink()
