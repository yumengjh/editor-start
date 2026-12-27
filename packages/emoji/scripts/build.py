"""Make the web fonts of this package from Android's own emoji fonts.

    python3 -m venv /tmp/fonts && /tmp/fonts/bin/pip install fonttools brotli
    /tmp/fonts/bin/python scripts/build.py NotoColorEmoji.ttf NotoColorEmojiFlags.ttf

Both are in /system/fonts of an Android device (12 or later keeps the flags
apart), under the SIL Open Font License. Their pictures are stored in a form
(CBDT) that Safari cannot read; here they move, unchanged, into the form of
Apple's own emoji font (sbix), which Safari and Chrome both draw.
"""

import os
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._g_l_y_f import Glyph
from fontTools.ttLib.tables.sbixGlyph import Glyph as Picture
from fontTools.ttLib.tables.sbixStrike import Strike

FAMILY = "Folio Emoji"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "files")
CSS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "style.css")
SIZE = 400_000

ZWJ, VS16 = 0x200D, 0xFE0F
TONES = set(range(0x1F3FB, 0x1F400))
SIGNS = {ZWJ, VS16, 0x20E3, 0x2640, 0x2642, *range(0xE0020, 0xE0080)} | TONES
# Written as text far more often than as pictures: left to the text's font.
TEXT = {0xA9, 0xAE, 0x203C, 0x2049, 0x2122, 0x2139, 0x24C2, 0x25AA, 0x25AB, 0x25B6, 0x25C0}
TEXT |= {0x2611, 0x2714, 0x2716, 0x3030, 0x303D, 0x3297, 0x3299, *range(0x2194, 0x21AB), *range(0x25FB, 0x25FF)}
# What follows a joiner. The fonts hold every sequence backwards too, for
# right-to-left text: those begin with one of these and are left out.
FOLLOWS = SIGNS | {0x2695, 0x2696, 0x2708, 0x2744, 0x2764, 0x2B1B, 0x26A7, 0x2620, 0x1F308, 0x1F525, 0x1FA79}
FOLLOWS |= {0x1F32B, 0x1F4A8, 0x1F4AB, 0x1F5E8, 0x1F9BA, 0x1F91D, 0x1F48B, 0x1F384, 0x1F37C, 0x1F466, 0x1F467}
FOLLOWS |= {0x1F33E, 0x1F373, 0x1F393, 0x1F3A4, 0x1F3A8, 0x1F3EB, 0x1F3ED, 0x1F4BB, 0x1F4BC, 0x1F527, 0x1F52C}
FOLLOWS |= {0x1F680, 0x1F692, *range(0x1F9AF, 0x1F9B4), 0x1F9BC, 0x1F9BD}
# Whatever their size: they are made of each other.
COUPLES, PERSON, FLAGS = {0x1F468, 0x1F469}, {0x1F9D1}, set(range(0x1F1E6, 0x1F200))
# The people most used in notes: shrugging, raising a hand, running...
FACES = {*range(0x1F600, 0x1F645), *range(0x1F910, 0x1F930), *range(0x1F970, 0x1F97B), 0x1F9D0, *range(0x1FAE0, 0x1FAE8)}
COMMON = {0x1F937, 0x1F926, 0x1F64B, 0x1F645, 0x1F646, 0x1F647, 0x1F481, 0x1F3C3, 0x1F6B6, 0x1F9D8}


class Source:
    def __init__(self, path):
        self.path = path
        font = TTFont(path)
        self.sizes = {g: len(d.imageData) for g, d in font["CBDT"].strikeData[0].items()}
        self.styled = {c for t in font["cmap"].tables if t.format == 14 for c, _ in t.uvsDict.get(VS16, [])}
        cmap = {c: g for c, g in font.getBestCmap().items() if c < 0xE000 or 0xFE00 <= c < 0xF0000}
        back = defaultdict(list)
        for c, g in cmap.items():
            back[g].append(c)
        spelled = defaultdict(list)
        for table in ligature_tables(font):
            for first, ligatures in table.ligatures.items():
                for lig in ligatures:
                    names = (first, *lig.Component)
                    if all(back[n] for n in names):
                        spelled[lig.LigGlyph].append(tuple(back[n][0] for n in names))
        self.cmap = cmap
        self.sequences = {}
        for glyph, ways in spelled.items():
            forwards = [w for w in ways if w[0] not in FOLLOWS]
            # A burning heart begins with the heart, a child on its own with itself.
            forwards = forwards or [w for w in ways if w[0] == 0x2764] or [w for w in ways if w[0] not in SIGNS]
            for way in forwards:
                self.sequences[way] = glyph
        self.bases = defaultdict(int)
        for c, g in cmap.items():
            if g in self.sizes and c > 0xFF and c not in TEXT and c not in SIGNS - {0x2640, 0x2642}:
                self.bases[c] += self.sizes[g]
        for way, g in self.sequences.items():
            if way[0] > 0xFF and way[0] not in TEXT:
                self.bases[way[0]] += self.sizes.get(g, 0)


def ligature_tables(font):
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            table = getattr(table, "ExtSubTable", table)
            if hasattr(table, "ligatures"):
                yield table


def parts_of(source, bases):
    return {c for way in source.sequences if way[0] in bases for c in way[1:]}


def write(source, bases, name):
    """One font with these emoji, and every sequence that begins with one."""
    font = TTFont(source.path)
    parts = parts_of(source, bases)
    back = {g: c for c, g in source.cmap.items()}
    for table in ligature_tables(font):
        table.ligatures = {
            first: [lig for lig in ligatures if (back.get(first), *(back.get(n) for n in lig.Component)) in source.sequences]
            for first, ligatures in table.ligatures.items()
            if back.get(first) in bases
        }
    options = Options()
    options.layout_features = ["*"]
    options.notdef_outline = True
    options.drop_tables += ["meta", "vhea", "vmtx"]
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=bases | parts | {ZWJ, VS16})
    subsetter.subset(font)
    to_apple(font)
    font.flavor = "woff2"
    font.recalcTimestamp = False
    path = os.path.join(OUT, f"{name}.woff2")
    font.save(path)
    return os.path.getsize(path)


def to_apple(font):
    order = font.getGlyphOrder()
    strike = font["CBDT"].strikeData[0]
    index = font["CBLC"].strikes[0]
    ppem = index.bitmapSizeTable.ppemY
    scale = font["head"].unitsPerEm / ppem
    shared = {n: t.metrics for t in index.indexSubTables if hasattr(t, "metrics") for n in t.names}
    pictures = Strike(ppem=ppem, resolution=72)
    glyf = newTable("glyf")
    glyf.glyphs = {g: Glyph() for g in order}
    glyf.glyphOrder = order
    for g in order:
        data = strike.get(g)
        if data is None:
            continue
        m = getattr(data, "metrics", None) or shared[g]
        left = getattr(m, "BearingX", None) if hasattr(m, "BearingX") else m.horiBearingX
        top = getattr(m, "BearingY", None) if hasattr(m, "BearingY") else m.horiBearingY
        pictures.glyphs[g] = Picture(glyphName=g, graphicType="png ", imageData=data.imageData, originOffsetX=0, originOffsetY=0)
        # Chrome places a picture by the outline's box, cuts off what is outside
        # it and draws nothing without one: two points at the picture's corners,
        # which show nothing themselves.
        pen = TTGlyphPen(None)
        pen.moveTo((round(left * scale), round((top - m.height) * scale)))
        pen.lineTo((round((left + m.width) * scale), round(top * scale)))
        pen.closePath()
        glyf.glyphs[g] = pen.glyph()
    sbix = newTable("sbix")
    sbix.version, sbix.flags, sbix.numStrikes, sbix.strikes = 1, 1, 1, {ppem: pictures}
    font["glyf"], font["loca"], font["sbix"] = glyf, newTable("loca"), sbix
    del font["CBDT"], font["CBLC"]
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    for key in (
        "maxTwilightPoints maxStorage maxFunctionDefs maxInstructionDefs maxStackElements maxSizeOfInstructions "
        "maxPoints maxContours maxCompositePoints maxCompositeContours maxComponentElements maxComponentDepth"
    ).split():
        setattr(maxp, key, 0)
    maxp.maxZones = 1
    font["head"].glyphDataFormat = font["head"].indexToLocFormat = 0


def chunks(source):
    """
    Groups of emoji, one file each, the most used last.

    A browser goes through the files from the last to the first and downloads
    every one that has any character of the emoji, until one has them all. Skin
    tones, joiners and U+FE0F are in many files, so a heart or a thumb must
    be found before the files of people are reached.
    """
    left = set(source.bases)

    def take(wanted):
        got = left & wanted
        left.difference_update(got)
        return [got] if got else []

    toned = {w[0] for w in source.sequences if TONES & set(w)}
    joined = {w[0] for w in source.sequences if ZWJ in w}
    signs = take((source.styled | (joined - toned)) - toned)
    hands = take(toned - joined)
    couples, person, flags, common = take(COUPLES), take(PERSON), take(FLAGS), take(COMMON)
    people = split(source, left & toned)
    faces = take(FACES - toned)
    plain = split(source, left - toned)
    return people + person + couples + common + flags + plain + faces + hands + signs


def split(source, codes):
    groups, size = [], SIZE
    for c in sorted(codes):
        if size + source.bases[c] > SIZE:
            groups.append(set())
            size = 0
        groups[-1].add(c)
        size += source.bases[c]
    return groups


def ranges(codes):
    out, run = [], []
    for c in sorted(codes):
        if run and c == run[-1] + 1:
            run.append(c)
            continue
        if run:
            out.append(run)
        run = [c]
    out.append(run)
    return ",".join(f"U+{r[0]:X}" + (f"-{r[-1]:X}" if len(r) > 1 else "") for r in out)


def large(every):
    """Apple's own as wide as these, for large text while a file is on its way.

    Above 20 px or so they are 1 em wide and these 1.245: a title would jump
    when the file comes. Below that they are as wide already.
    """
    return (
        f'@font-face {{\n\tfont-family: "{FAMILY} Large";\n\tsrc: local("Apple Color Emoji");\n'
        f"\tsize-adjust: 124.5%;\n\tunicode-range: {ranges(every)};\n}}\n"
    )


def main():
    os.makedirs(OUT, exist_ok=True)
    for old in os.listdir(OUT):
        if old.endswith(".woff2"):
            os.remove(os.path.join(OUT, old))
    made = [(source, bases) for source in map(Source, sys.argv[1:]) for bases in chunks(source)]
    names = [f"emoji-{n:02}" for n in range(1, len(made) + 1)]
    with ProcessPoolExecutor(4) as pool:
        sizes = list(pool.map(write, *zip(*made), names))
    rules, every = [], set()
    for (source, bases), name, size in zip(made, names, sizes):
        print(f"{name} {len(bases):4} emoji {size / 1000:6.0f} kB  {''.join(map(chr, sorted(bases)[:12]))}")
        every |= bases | parts_of(source, bases)
        rules.append(
            f'@font-face {{\n\tfont-family: "{FAMILY}";\n\tsrc: url("./files/{name}.woff2") format("woff2");\n'
            f"\tfont-display: swap;\n\tunicode-range: {ranges(bases | parts_of(source, bases))};\n}}\n"
        )
    rules.append(large(every))
    with open(CSS, "w", encoding="utf-8") as f:
        f.write("/* Made by scripts/build.py. The order matters, see chunks() there. */\n" + "".join(rules))
    print(f"{len(made)} files, {sum(sizes) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
