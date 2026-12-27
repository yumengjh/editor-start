"""A font with one letter: "@", empty and without width, as tall as the text around it.
Prints it as base64, for src/style.css. No dependencies."""
import base64
import struct

UPM, UP, DOWN = 1000, 950, 250


def pad(data):
    return data + b"\0" * (-len(data) % 4)


# .notdef is a small triangle: some readers refuse a font without any outline.
notdef = pad(
    struct.pack(">5h", 1, 0, 0, 100, 100)
    + struct.pack(">HH", 2, 0)
    + bytes([1, 1, 1])
    + struct.pack(">3h3h", 0, 100, -50, 0, 0, 100)
)
glyf = notdef
loca = struct.pack(">3H", 0, len(notdef) // 2, len(notdef) // 2)
hmtx = struct.pack(">HhHh", 500, 0, 0, 0)
sub = struct.pack(">7H", 4, 32, 0, 4, 4, 1, 0)
sub += struct.pack(">2H H 2H 2H 2H", 0x40, 0xFFFF, 0, 0x40, 0xFFFF, (1 - 0x40) & 0xFFFF, 1, 0, 0)
cmap = struct.pack(">HHHHL", 0, 1, 3, 1, 12) + sub
head = struct.pack(">LLLLHHqqhhhhHHhhh", 0x10000, 0x10000, 0, 0x5F0F3CF5, 3, UPM, 0, 0, 0, 0, 100, 100, 0, 8, 2, 0, 0)
hhea = struct.pack(">LhhhHhhhhhhhhhhhH", 0x10000, UP, -DOWN, 0, 500, 0, 0, 100, 1, 0, 0, 0, 0, 0, 0, 0, 2)
maxp = struct.pack(">LHHHHHHHHHHHHHH", 0x10000, 2, 3, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)
os2 = struct.pack(">HhHHH", 4, 250, 400, 5, 0) + struct.pack(">10h", *[0] * 10) + struct.pack(">h", 0) + bytes(10)
os2 += struct.pack(">4L", 1, 0, 0, 0) + b"YUMG" + struct.pack(">HHH", 0x40, 0x40, 0x40)
os2 += struct.pack(">hhhHH", UP, -DOWN, 0, UP, DOWN) + struct.pack(">LL", 1, 0) + struct.pack(">hhHHH", 0, 0, 0, 0x20, 1)
post = struct.pack(">LLhhLLLLL", 0x30000, 0, 0, 0, 0, 0, 0, 0, 0)
names = [(1, "yd-at"), (2, "Regular"), (3, "yd-at 1"), (4, "yd-at"), (5, "Version 1.0"), (6, "yd-at")]
records, text = b"", b""
for number, value in names:
    raw = value.encode("utf-16-be")
    records += struct.pack(">6H", 3, 1, 0x409, number, len(raw), len(text))
    text += raw
name = struct.pack(">HHH", 0, len(names), 6 + len(records)) + records + text

tables = {"OS/2": os2, "cmap": cmap, "glyf": glyf, "head": head, "hhea": hhea, "hmtx": hmtx, "loca": loca, "maxp": maxp, "name": name, "post": post}


def total(data):
    data = pad(data)
    return sum(struct.unpack(f">{len(data) // 4}L", data)) & 0xFFFFFFFF


offset = 12 + 16 * len(tables)
directory = struct.pack(">LHHHH", 0x10000, len(tables), 128, 3, 16 * len(tables) - 128)
body = b""
for tag, data in tables.items():
    directory += tag.encode() + struct.pack(">LLL", total(data), offset + len(body), len(data))
    body += pad(data)
font = bytearray(directory + body)
at = font.index(struct.pack(">L", 0x5F0F3CF5)) - 4
font[at : at + 4] = struct.pack(">L", (0xB1B0AFBA - total(bytes(font))) & 0xFFFFFFFF)
print(base64.b64encode(bytes(font)).decode())
