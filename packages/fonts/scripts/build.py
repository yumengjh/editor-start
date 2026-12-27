"""Puts together the three fonts as many small files, and style.css.

    uv run --with fonttools --with brotli scripts/build.py <a folder with>
        serif.css           Google Fonts' style sheet of Noto Serif SC, weight 400,
                            asked for as a browser that knows woff2; its files are
                            fetched into the folder if they are not there
        kai/                the npm package lxgw-wenkai-lite-webfont, unpacked
        ZhuqueFangsong.ttf  https://github.com/TrionesType/zhuque

The first two come in small files already, by how often characters are used
together, so that a page needs few of them. FangSong is cut the same way here.
"""

import re
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
from shutil import copyfile
from urllib.request import urlretrieve

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path()
HERE = Path(__file__).resolve().parent.parent
# Latin letters, digits and the marks between them: one file of their own.
LATIN = set(range(0x20, 0x7F)) | set(range(0xA0, 0x180)) | set(range(0x2010, 0x2028)) | {0x2030, 0x20AC, 0x2122}


def groups():
    seen, out = set(LATIN), [set(LATIN)]
    for found in re.findall(r"unicode-range:\s*([^;]+);", (SOURCE / "serif.css").read_text()):
        chars = set()
        for part in found.split(","):
            low, _, high = part.strip()[2:].partition("-")
            chars |= set(range(int(low, 16), int(high or low, 16) + 1))
        # The style sheet has a rule for each weight, and scripts beside Chinese.
        chars -= seen
        if any(0x3000 <= char <= 0x9FFF or 0xFF00 <= char <= 0xFFEF for char in chars):
            seen |= chars
            out.append(chars)
    return out


def ranges(chars):
    out, chars = [], sorted(chars)
    start = last = chars[0]
    for char in chars[1:] + [None]:
        if char is not None and char == last + 1:
            last = char
            continue
        out.append(f"U+{start:X}" if start == last else f"U+{start:X}-{last:X}")
        start = last = char
    return ",".join(out)


def cut(job):
    source, chars, target = job
    font = TTFont(source)
    chars = chars & set(font.getBestCmap())
    if not chars:
        return None
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["kern", "locl", "ccmp", "mark"]
    options.hinting = False
    options.name_IDs = [0, 13, 14]
    options.notdef_outline = False
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=chars)
    cutter.subset(font)
    # Not when it was made: the same input gives the same files.
    font["head"].modified = font["head"].created
    font.recalcTimestamp = False
    font.flavor = "woff2"
    font.save(target)
    return ranges(chars)


def without_emoji(covers):
    """They would be fetched for an emoji, which another font draws."""
    parts = covers.split(",")
    return ",".join(part for part in parts if int(re.split("[-+]", part)[1], 16) < 0x1F000)


def rule(family, name, covers):
    return (
        f'@font-face{{font-family:"{family}";src:url("./files/{name}") format("woff2");'
        f"font-display:swap;unicode-range:{covers}}}"
    )


def ready(sheet):
    """The file and the characters of each rule of a style sheet."""
    text = re.sub(r"/\*.*?\*/", "", sheet.read_text(), flags=re.S)
    for face in re.findall(r"@font-face\s*{(.*?)}", text, flags=re.S):
        source = re.search(r"url\([\"']?([^\"')]+\.woff2)", face)[1]
        yield source, re.sub(r"\s", "", re.search(r"unicode-range:\s*([^;}]+)", face)[1])


def song():
    folder = SOURCE / "serif"
    folder.mkdir(exist_ok=True)
    rules = list(ready(SOURCE / "serif.css"))
    paths = [folder / source.rsplit("/", 1)[1] for source, _ in rules]
    missing = [(source, path) for (source, _), path in zip(rules, paths) if not path.exists()]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda job: urlretrieve(*job), missing))
    return [(path, covers) for path, (_, covers) in zip(paths, rules)]


def kai():
    sheet = SOURCE / "kai" / "lxgwwenkailite-regular.css"
    return [(sheet.parent / source, covers) for source, covers in ready(sheet)]


def fangsong():
    source, folder = SOURCE / "ZhuqueFangsong.ttf", SOURCE / "fangsong"
    folder.mkdir(exist_ok=True)
    jobs = [(source, chars, folder / f"{i:03}.woff2") for i, chars in enumerate(groups())]
    with ProcessPoolExecutor(4) as pool:
        made = list(pool.map(cut, jobs))
    return [(target, covers) for (_, _, target), covers in zip(jobs, made) if covers]


def main():
    files = HERE / "files"
    files.mkdir(exist_ok=True)
    for old in files.glob("*.woff2"):
        old.unlink()
    css = []
    for family, short, parts in [
        ("Yue Song", "song", song()),
        ("Yue FangSong", "fangsong", fangsong()),
        ("Yue Kai", "kai", kai()),
    ]:
        sizes = []
        for i, (path, covers) in enumerate(parts):
            covers = without_emoji(covers)
            if not covers:
                continue
            name = f"{short}-{i:03}.woff2"
            copyfile(path, files / name)
            css.append(rule(family, name, covers))
            sizes.append((files / name).stat().st_size)
        print(f"{family}: {len(sizes)} files, {sum(sizes) // 1024} KB, largest {max(sizes) // 1024} KB")
    (HERE / "style.css").write_text(
        "/* Made by scripts/build.py. SIL Open Font License 1.1, see LICENSE. */\n" + "\n".join(css) + "\n"
    )


if __name__ == "__main__":
    main()
