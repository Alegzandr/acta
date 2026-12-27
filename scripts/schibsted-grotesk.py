"""Makes the two files of assets/fonts/schibsted-grotesk from those of Google Fonts
(github.com/google/fonts, ofl/schibstedgrotesk). Needs `pip install fonttools brotli`.

    python scripts/schibsted-grotesk.py <folder of the .ttf files>

Two changes, which the licence allows as it reserves no name:
- `tnum` widens the digits alone. As drawn, it gives commas, full stops and colons the width of
  a digit too, and tears holes in times, sizes and the client's document.
- The non-breaking hyphen is the hyphen, or it would come from the system's font.
"""

import sys
from pathlib import Path

from fontTools.ttLib import TTFont

DIGITS = {"zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"}
OUT = Path(__file__).parent.parent / "assets/fonts/schibsted-grotesk"

for source, name in (
    ("SchibstedGrotesk[wght].ttf", "SchibstedGrotesk"),
    ("SchibstedGrotesk-Italic[wght].ttf", "SchibstedGrotesk-Italic"),
):
    font = TTFont(Path(sys.argv[1]) / source)
    gsub = font["GSUB"].table
    lookups = {i for r in gsub.FeatureList.FeatureRecord if r.FeatureTag == "tnum" for i in r.Feature.LookupListIndex}
    for index in lookups:
        for table in gsub.LookupList.Lookup[index].SubTable:
            table = getattr(table, "ExtSubTable", table)
            table.mapping = {glyph: other for glyph, other in table.mapping.items() if glyph in DIGITS}
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap[0x2010] = table.cmap[0x2011] = table.cmap[ord("-")]
    font.flavor = "woff2"
    font.save(OUT / f"{name}.woff2")
