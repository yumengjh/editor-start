/**
 * How a picture is drawn well, for a model that cannot see what it makes: the
 * skill of the tool `draw`. The pictures in it were drawn with the tool and
 * looked at, small and large; a test keeps them drawable. It is fetched when a
 * model asks for it.
 */

const FLOWER = `<defs>
<g id="b"><path d="M50 40C42 33 39 19 45 11C47 8 49 10 50 12C51 10 53 8 55 11C61 19 58 33 50 40Z" fill="#d9668f"/><path d="M50 40C49 30 49 21 50 14" fill="none" stroke="#b8436f" stroke-width=".6"/></g>
<g id="f"><path d="M50 40C43 34 41 22 45 15C47 12 49 14 50 16C51 14 53 12 55 15C59 22 57 34 50 40Z" fill="#f794b4" stroke="#cf5a83" stroke-width=".7"/><path d="M50 40C53 33 56 25 55 15C59 22 57 34 50 40Z" fill="#e0688f" opacity=".55"/><path d="M48 34C44 28 44 21 46 17C48 22 48 28 48 34Z" fill="#ffd6e2" opacity=".9"/><path d="M50 37C50 31 50 26 50.5 21" fill="none" stroke="#c84c78" stroke-width=".5"/></g>
</defs>
<path d="M50 42C48 58 54 74 48 98" fill="none" stroke="#2f7a45" stroke-width="3"/>
<path d="M49.4 46C47.6 60 53 74 47.4 96" fill="none" stroke="#74c285" stroke-width="1"/>
<path d="M50.5 78C56 64 71 59 84 62C80 76 65 84 50.5 78Z" fill="#4fa564" stroke="#2f7a45" stroke-width=".8"/>
<path d="M50.5 78C60 74 72 68 84 62C80 76 65 84 50.5 78Z" fill="#348a4c" opacity=".7"/>
<path d="M50.5 78C61 73 72 67 82 63M60 74C62 70 65 67 68 65M67 70C69 67 72 65 75 63.5" fill="none" stroke="#a9dfb4" stroke-width=".6"/>
<path d="M49.5 89C43 77 29 74 18 79C23 90 37 95 49.5 89Z" fill="#63b877" stroke="#2f7a45" stroke-width=".8"/>
<path d="M49.5 89C39 85 28 81 18 79C23 90 37 95 49.5 89Z" fill="#3f9657" opacity=".7"/>
<path d="M49.5 89C39 85 29 81 20 79.5M40 85C37 81 34 79 31 77.5" fill="none" stroke="#b8e6c1" stroke-width=".6"/>
<use href="#b" transform="rotate(22.5 50 40)"/><use href="#b" transform="rotate(67.5 50 40)"/><use href="#b" transform="rotate(112.5 50 40)"/><use href="#b" transform="rotate(157.5 50 40)"/><use href="#b" transform="rotate(202.5 50 40)"/><use href="#b" transform="rotate(247.5 50 40)"/><use href="#b" transform="rotate(292.5 50 40)"/><use href="#b" transform="rotate(337.5 50 40)"/>
<use href="#f" transform="rotate(4 50 40)"/><use href="#f" transform="rotate(49 50 40)"/><use href="#f" transform="rotate(92 50 40)"/><use href="#f" transform="rotate(137 50 40)"/><use href="#f" transform="rotate(183 50 40)"/><use href="#f" transform="rotate(227 50 40)"/><use href="#f" transform="rotate(271 50 40)"/><use href="#f" transform="rotate(316 50 40)"/>
<circle cx="50" cy="40" r="7.6" fill="#a8324f" opacity=".45"/>
<circle cx="50" cy="40" r="6.2" fill="#f2a52b" stroke="#b86d10" stroke-width=".7"/>
<circle cx="48.6" cy="38.6" r="4.2" fill="#ffd257"/><circle cx="47.6" cy="37.4" r="1.7" fill="#fff1b0"/>
<g fill="#9a5608"><circle cx="52.6" cy="42.6" r=".8"/><circle cx="50" cy="44" r=".7"/><circle cx="53.6" cy="39.6" r=".7"/><circle cx="50.8" cy="40.6" r=".7"/></g>
<g fill="#ffe28a" stroke="#c77d0a" stroke-width=".4"><circle cx="50" cy="31.6" r="1.1"/><circle cx="56" cy="34" r="1.1"/><circle cx="58.4" cy="40" r="1.1"/><circle cx="56" cy="46" r="1.1"/><circle cx="50" cy="48.4" r="1.1"/><circle cx="44" cy="46" r="1.1"/><circle cx="41.6" cy="40" r="1.1"/><circle cx="44" cy="34" r="1.1"/></g>`;

const CAT = `<ellipse cx="51" cy="95" rx="30" ry="3.6" fill="#3b2a1a" opacity=".18"/>
<path d="M64 88C80 90 88 78 82 66C80 61 74 62 75 67C78 76 73 82 62 80Z" fill="#e58f3f" stroke="#a85a1c" stroke-width=".9"/>
<path d="M82 66C80 61 74 62 75 67C75.6 69 76 70.6 76 72C78 72 82 71 83.4 70Z" fill="#fff3e0"/>
<path d="M36 94C28 80 31 62 41 53H59C69 62 72 80 64 94Z" fill="#f4a859" stroke="#a85a1c" stroke-width=".9"/>
<path d="M59 53C69 62 72 80 64 94H57C65 82 65 66 55 53Z" fill="#cf7429" opacity=".5"/>
<path d="M50 58C41 62 39 78 44 92H56C61 78 59 62 50 58Z" fill="#fff3e0"/>
<path d="M33 72C36 71 38 72 39.4 73.6M32.6 79C36 78 38 79 39.6 80.6M67 72C64 71 62 72 60.6 73.6M67.4 79C64 78 62 79 60.4 80.6" fill="none" stroke="#c4691f" stroke-width="1.5"/>
<path d="M38 95C35 90 38 86 43 86C48 86 50 90 48.4 95Z" fill="#fff8ec" stroke="#a85a1c" stroke-width=".8"/><path d="M62 95C65 90 62 86 57 86C52 86 50 90 51.6 95Z" fill="#fff8ec" stroke="#a85a1c" stroke-width=".8"/>
<path d="M41.4 95V92M44.8 95V92M55.2 95V92M58.6 95V92" fill="none" stroke="#a85a1c" stroke-width=".7"/>
<path d="M25 34C22 22 23 12 26 7C34 9 41 14 44 20Z" fill="#f4a859" stroke="#a85a1c" stroke-width=".9"/><path d="M75 34C78 22 77 12 74 7C66 9 59 14 56 20Z" fill="#e8964a" stroke="#a85a1c" stroke-width=".9"/>
<path d="M28 26C26.4 19 27 14 28.4 11.6C33 13.6 37 17 39 20.4Z" fill="#f7b3a6"/><path d="M72 26C73.6 19 73 14 71.6 11.6C67 13.6 63 17 61 20.4Z" fill="#ea9a8c"/>
<path d="M22 37C21 23 35 16 50 16C65 16 79 23 78 37C78.6 50 65 58 50 58C35 58 21.4 50 22 37Z" fill="#f7b066" stroke="#a85a1c" stroke-width=".9"/>
<path d="M66 19C75 23 79 30 78 37C78.6 50 65 58 50 58C62 54 74 42 66 19Z" fill="#d9802f" opacity=".45"/>
<path d="M28 26C33 20 41 18 48 18C41 20 34 24 30 31Z" fill="#ffd9a6" opacity=".8"/>
<path d="M50 17V25M44.6 17.6C45 20.6 45.6 22.6 46.4 24.4M55.4 17.6C55 20.6 54.4 22.6 53.6 24.4M22.6 39C26 38.6 28 39 30 40M23.6 44.6C27 43.6 29 43.8 31 44.6M77.4 39C74 38.6 72 39 70 40M76.4 44.6C73 43.6 71 43.8 69 44.6" fill="none" stroke="#c4691f" stroke-width="1.7"/>
<ellipse cx="45" cy="47.6" rx="7.4" ry="5.8" fill="#fff8ec"/><ellipse cx="55" cy="47.6" rx="7.4" ry="5.8" fill="#fff3e0"/><ellipse cx="50" cy="52.4" rx="5" ry="3.4" fill="#fff3e0"/>
<ellipse cx="37" cy="37" rx="6.2" ry="7" fill="#fff" stroke="#6b3a14" stroke-width="1"/><ellipse cx="63" cy="37" rx="6.2" ry="7" fill="#fff" stroke="#6b3a14" stroke-width="1"/>
<ellipse cx="37.6" cy="37.6" rx="5" ry="6" fill="#4fae7b"/><ellipse cx="62.4" cy="37.6" rx="5" ry="6" fill="#4fae7b"/>
<path d="M33 40C34 44 41 44 42.4 40C41 41.6 35 41.6 33 40ZM57.6 40C59 44 66 44 67 40C65 41.6 59 41.6 57.6 40Z" fill="#a8e6c0"/>
<ellipse cx="37.8" cy="37.4" rx="2.7" ry="4.8" fill="#24160c"/><ellipse cx="62.2" cy="37.4" rx="2.7" ry="4.8" fill="#24160c"/>
<circle cx="36" cy="34.8" r="1.7" fill="#fff"/><circle cx="60.4" cy="34.8" r="1.7" fill="#fff"/><circle cx="39.4" cy="40.4" r=".8" fill="#fff"/><circle cx="63.8" cy="40.4" r=".8" fill="#fff"/>
<ellipse cx="29.6" cy="47.6" rx="3.6" ry="2" fill="#f2786a" opacity=".45"/><ellipse cx="70.4" cy="47.6" rx="3.6" ry="2" fill="#f2786a" opacity=".45"/>
<path d="M47 44.4C48 43.2 52 43.2 53 44.4C53 46 51.4 47.4 50 47.8C48.6 47.4 47 46 47 44.4Z" fill="#e8707a" stroke="#a83f4a" stroke-width=".6"/><path d="M48.4 44.6C49 44 50 43.9 50.8 44.2" fill="none" stroke="#ffc9cd" stroke-width=".7"/>
<path d="M50 47.8V49.6C49 52 45.6 52 44.6 50M50 49.6C51 52 54.4 52 55.4 50" fill="none" stroke="#7a3f1a" stroke-width=".9"/>
<path d="M38 47.4C32 46 26 45.6 19 46.6M38 49.6C32 49.6 26 50.6 20.6 52.6M62 47.4C68 46 74 45.6 81 46.6M62 49.6C68 49.6 74 50.6 79.4 52.6" fill="none" stroke="#fff" stroke-width="1.1"/><path d="M38 47.8C32 46.4 26 46 19 47M62 47.8C68 46.4 74 46 81 47" fill="none" stroke="#8a5a30" stroke-width=".5"/>
<path d="M37 56.4C45 60.4 55 60.4 63 56.4L62 60.4C54 64 46 64 38 60.4Z" fill="#d8414f" stroke="#96242f" stroke-width=".6"/><path d="M39 58.6C46 61.4 54 61.4 60 58.8" fill="none" stroke="#ff8b93" stroke-width=".7"/>
<circle cx="50" cy="64.4" r="3.4" fill="#f5c242" stroke="#a8730f" stroke-width=".7"/><circle cx="49" cy="63.2" r="1.1" fill="#fff3bf"/><path d="M47 65H53M50 65V67" fill="none" stroke="#8a5c08" stroke-width=".7"/>`;

const LAKE = `<path d="M8 22Q8 10 20 10H80Q92 10 92 22V60H8Z" fill="#8fd0ee"/>
<path d="M8 34C30 30 60 36 92 30V60H8Z" fill="#bfe6f3"/><path d="M8 44C36 40 64 46 92 41V60H8Z" fill="#fde7c6"/>
<circle cx="71" cy="25" r="10" fill="#fff4c9" opacity=".55"/><circle cx="71" cy="25" r="6.4" fill="#ffd96a"/><circle cx="69.6" cy="23.6" r="4" fill="#fff0b0"/>
<path d="M18 24C18 20 24 19 26 22C28 18 35 19 35 23C39 22 41 27 37 28H19C15 28 15 24 18 24Z" fill="#fff"/><path d="M17 26.6C24 28 32 27 39 26C39.6 27.4 38.6 28 37 28H19C17.6 28 17 27.4 17 26.6Z" fill="#c9e3f0"/>
<path d="M8 50L22 36L31 45L44 28L60 47L70 38L92 55V62H8Z" fill="#8aa6c9"/>
<path d="M44 28L60 47L70 38L92 55V62H52L49 48L46 41Z" fill="#6b88b0"/>
<path d="M44 28L36.6 37.6L40 36.4L42.4 40L45 36.6L48 39.6L51.6 37Z" fill="#fff"/><path d="M44 28L45 36.6L48 39.6L51.6 37Z" fill="#d3e2f2"/>
<path d="M22 36L17.6 40.4L20.6 40L22.6 42L25.6 39.6Z" fill="#f4f9ff"/><path d="M70 38L66 41.6L69 41.4L71 43.4L75 41.8Z" fill="#e3edf8"/>
<path d="M8 56C20 50 32 52 44 56C58 52 76 51 92 56V64H8Z" fill="#5f9a6b"/><path d="M44 57C58 53 76 52 92 57V64H30Z" fill="#44805a"/>
<path d="M8 62H92V78Q92 90 80 90H20Q8 90 8 78Z" fill="#4fa3c7"/><path d="M8 62H92V68C64 72 36 66 8 70Z" fill="#8fcfe3"/>
<path d="M34 63L44 76L54 63Z" fill="#7b9cc0" opacity=".5"/><path d="M67 65H75M69 67.6H77M66 70.2H72" fill="none" stroke="#ffe9a8" stroke-width="1.4"/>
<path d="M14 72H28M48 70H62M62 76H82M22 80H42M52 84H72M36 74H44" fill="none" stroke="#d9f3fa" stroke-width=".9"/>
<g id="t"><path d="M17 66V60" fill="none" stroke="#5a3b22" stroke-width="1.8"/><path d="M17 38L10.6 49H13.4L8.8 56H12.4L8 63H26L21.6 56H25.2L20.6 49H23.4Z" fill="#2f6b48"/><path d="M17 38L18 48L17.4 55L19 63H26L21.6 56H25.2L20.6 49H23.4Z" fill="#1f4f36"/><path d="M16 43L13.4 48M15 50L12 55M14 57L11 62" fill="none" stroke="#6fb486" stroke-width=".9"/></g>
<use href="#t" transform="translate(7.6 23.6) scale(.7)"/><use href="#t" transform="translate(69 13) scale(.86)"/><use href="#t" transform="translate(66.6 26) scale(.62)"/>
<path d="M8 74C16 71 26 74 32 80C36 84 38 87 38 90H20Q8 90 8 78Z" fill="#7fbf63"/><path d="M8 80C16 77 24 80 28 85C30 87 30 89 30 90H20Q8 90 8 78Z" fill="#5a9c48"/>
<path d="M13 78L12 73.6M15 78L16 73M22 80L21.6 75.6M24 80.6L26 76.6" fill="none" stroke="#3f7a35" stroke-width=".9"/>
<circle cx="18" cy="82" r="1.5" fill="#ff7c8f"/><circle cx="18" cy="82" r=".6" fill="#ffe07a"/><circle cx="24" cy="85" r="1.5" fill="#fff"/><circle cx="24" cy="85" r=".6" fill="#ffc83d"/><circle cx="12.6" cy="85" r="1.3" fill="#ffd84d"/>
<path d="M52 76H68C67 80 65 81.4 63 81.4H57C55 81.4 53 80 52 76Z" fill="#b5562f"/><path d="M60 76H68C67 80 65 81.4 63 81.4H60Z" fill="#8a3d1f"/><path d="M52 76H68" fill="none" stroke="#f0a676" stroke-width=".8"/><path d="M59.4 75V61C55 65 53.6 70 53.4 74Z" fill="#fffaf0"/><path d="M60.4 75V63C64 66 66 70 66.4 74Z" fill="#f2c9a6"/>`;

const CAKE = `<ellipse cx="50" cy="90" rx="38" ry="5" fill="#3a2a30" opacity=".16"/>
<ellipse cx="50" cy="85" rx="37" ry="6" fill="#dfe8f2" stroke="#9fb2c8" stroke-width=".7"/><ellipse cx="50" cy="83.8" rx="33" ry="4.6" fill="#fff"/>
<path d="M20 50L72 40C78 42 81 46 80 52V76L30 84C24 82 21 79 20 76Z" fill="#f7d79a"/>
<path d="M20 50L30 57V84C24 82 21 79 20 76Z" fill="#fff6ec"/>
<path d="M30 57L80 48V76L30 84Z" fill="#f3c77e"/><path d="M30 77L80 69V76L30 84Z" fill="#d99f4e" opacity=".55"/>
<path d="M30 66L80 57.4V62.4L30 71.4Z" fill="#fffaf2"/><path d="M30 69.6L80 60.8V62.4L30 71.4Z" fill="#ecd3bd"/>
<g fill="#e23c4a"><ellipse cx="38" cy="67.6" rx="3" ry="1.7"/><ellipse cx="50" cy="65.6" rx="3.2" ry="1.7"/><ellipse cx="62" cy="63.4" rx="3" ry="1.7"/><ellipse cx="73" cy="61.4" rx="2.8" ry="1.6"/></g>
<g fill="#ffb3ae"><ellipse cx="38" cy="67.6" rx="1.4" ry=".7"/><ellipse cx="50" cy="65.6" rx="1.4" ry=".7"/><ellipse cx="62" cy="63.4" rx="1.4" ry=".7"/><ellipse cx="73" cy="61.4" rx="1.3" ry=".7"/></g>
<g fill="#c98a3a"><circle cx="36" cy="62" r=".6"/><circle cx="44" cy="60.6" r=".6"/><circle cx="55" cy="58" r=".7"/><circle cx="66" cy="55.6" r=".6"/><circle cx="74" cy="54.4" r=".6"/><circle cx="41" cy="76" r=".7"/><circle cx="52" cy="73" r=".6"/><circle cx="60" cy="73.4" r=".7"/><circle cx="70" cy="69.6" r=".6"/></g>
<path d="M18 48C16 43 22 41 26 40L64 33C74 31 83 38 82 47C82 52 79 53 78 50C77 47 74 48 74 52C74 57 69 58 68 53C67 49 63 50 62 55C61 61 56 61 55 56C54 52 50 52 49 57C48 63 43 63 42 58C41 54 37 55 36 60C35 65 30 64 29 58C28 53 20 54 18 48Z" fill="#fff9f2" stroke="#d8b9a4" stroke-width=".7"/>
<path d="M29 58C28 53 20 54 18 48C28 51 40 49 50 47C62 45 74 42 82 44C83 50 79 53 78 50C77 47 74 48 74 52C74 57 69 58 68 53C67 49 63 50 62 55C61 61 56 61 55 56C54 52 50 52 49 57C48 63 43 63 42 58C41 54 37 55 36 60C35 65 30 64 29 58Z" fill="#f3dccb" opacity=".75"/>
<path d="M24 43C34 40 46 38 58 36" fill="none" stroke="#fff" stroke-width="1.6"/>
<path d="M30 42C28 37 34 34 38 36C39 31 47 31 48 36C53 34 57 39 53 42C46 46 36 46 30 42Z" fill="#fffdf9" stroke="#e0c4b2" stroke-width=".6"/><path d="M34 42C40 44 47 43 52 40C52 44 36 47 32 43Z" fill="#efd6c6"/>
<path d="M42 38C34 34 30 24 34 18C38 13 48 12 53 17C58 23 53 34 42 38Z" fill="#e8313f" stroke="#a5182a" stroke-width=".8"/>
<path d="M42 38C52 32 56 24 53 17C58 23 53 34 42 38Z" fill="#a5182a" opacity=".55"/><path d="M36 20C34 24 35 29 38 32C37 27 37 23 40 18C38 18 37 19 36 20Z" fill="#ff8e8c"/>
<g fill="#ffe08a"><ellipse cx="40" cy="22" rx=".7" ry="1.1"/><ellipse cx="46" cy="21" rx=".7" ry="1.1"/><ellipse cx="42.6" cy="26.6" rx=".7" ry="1.1"/><ellipse cx="48.6" cy="26" rx=".7" ry="1.1"/><ellipse cx="38.6" cy="28" rx=".6" ry="1"/><ellipse cx="44.6" cy="31.6" rx=".6" ry="1"/><ellipse cx="51.4" cy="21.6" rx=".6" ry="1"/></g>
<path d="M43 15C38 17 34 16 32 13C36 11 40 11 43 14C42 10 44 7 47 6C48 9 47 12 45 14C49 11 54 12 56 15C52 18 47 18 43 15Z" fill="#58ab55" stroke="#2f7436" stroke-width=".6"/><path d="M34 13.4C38 13 41 14 43.6 15M46.4 8C46 11 45 13 44 15M54 15C50 14.6 47 15 44.6 15.4" fill="none" stroke="#b5e3a5" stroke-width=".6"/>
<circle cx="68" cy="33" r="5.4" fill="#5a6fc4" stroke="#33448c" stroke-width=".7"/><path d="M71.6 29C74.4 33 72 38.4 67 38.3C71 36.4 72.6 33 71.6 29Z" fill="#33448c" opacity=".55"/><path d="M64.6 32C65 30 66.4 29 68 28.8" fill="none" stroke="#c3cefa" stroke-width="1.1"/><path d="M66.6 32.6L68 31.2L69.6 32.4L69 34.4H67.2Z" fill="#33448c"/>`;

export const body = `# Drawing a finished picture

You draw one \`doodle\` of the tool \`draw\` as SVG. The aim is a small finished illustration, as on a good sticker: full shapes, light and shadow, detail. Never a stick drawing, an outline without color, or a few circles put together. Only where the user asks for something simple, or for a check mark, an icon or lines, draw that, with \`plain: true\`.

You cannot see the picture, so work with numbers: decide where each part is before you write it.

## 1. Plan, in your head

- **Subject**: which kind, from which side, doing what. Not "a flower" but "a pink cosmos from the front, two leaves on a bent stem". Add one or two things that belong to it (a bud, a bell, a cup's steam), not more.
- **Boxes**: the square is 100 by 100, y goes down. Give every part its box, for instance: head 22–78 × 16–58, body 32–68 × 53–94. Fill the square from about 6 to 94. What is joined overlaps by 2 to 4: the stem begins inside the flower, the neck inside the head, a thorn inside the stem.
- **Order**: what is written later lies on top. Shadow on the ground, what is behind, body, head, face, small lights.
- **Light** comes from the upper left, for every part.

## 2. Colors

For each material (petals, leaves, fur, wood) four tones of one color:

| tone | for | petals | leaves | fur |
| --- | --- | --- | --- | --- |
| line | outline, creases | #cf5a83 | #2f7a45 | #a85a1c |
| dark | the side away from the light | #d9668f | #348a4c | #cf7429 |
| middle | the shape itself | #f794b4 | #4fa564 | #f4a859 |
| light | the side of the light | #ffd6e2 | #a9dfb4 | #ffd9a6 |

- Dark tones are fuller and a little cooler, never the middle one with gray in it. Light ones are warmer.
- An outline is the dark sister of its fill, not black. Black only for pupils, and then #24160c.
- One color leads, one goes with it, one small spot stands against them (the yellow middle of a pink flower, a red collar on an orange cat). 8 to 16 tones in all.
- \`#rrggbb\`, or \`opacity\` for shadows. The page behind may be light or dark: do not leave holes that count on white.

## 3. Each part in layers

A part that is larger than 10 units is made of these, in this order:

1. **Shape**: a closed path of curves (\`C\`) with the middle tone, outlined with .7 to 1 of the line tone. Living things are never exactly even: bend the stem, let one leaf be larger.
2. **Shadow**: a second closed path that shares the edge at the lower right and comes back through the inside with a curve, in the dark tone, \`opacity\` .45 to .6.
3. **Light**: a slim shape near the upper left edge, not touching it, in the light tone.
4. **Pattern**: what the thing is made of. Veins of a leaf, stripes of fur, crumbs, planks, seeds, folds: 3 to 8 small strokes or shapes, of different sizes.
5. **Spark**: a dot or short line of nearly white where it is shiny: eyes, fruit, metal, glass, water.

Small parts take 1 and one of the others. Where several parts lie side by side (petals, locks, leaves of a tree), first put one shape in the dark tone under all of them: else the page shows through between them.

## 4. What to look after

- **Flowers**: two rings of petals, the ring behind darker and turned by half a step. One petal in \`<g id>\` with its own shadow, light and vein, then \`<use href="#f" transform="rotate(45 50 40)"/>\` around the middle; give the turns 2 or 3 degrees of difference. A middle with a dark ring under it, light, seeds, stamens. Stem in two tones, leaves with veins. A rose or peony: no ring, but 10 to 14 petals laid over one another from the outside to the inside, each smaller and darker, two large ones in front that cross at the bottom.
- **Animals and people**: the head is large, a third to a half of the height. Eyes carry it: white, colored iris, dark pupil, a large spark at the upper left and a small one at the lower right, lids or lashes. Both eyes on one height, about one eye apart. Then nose, mouth, cheeks, ears with an inside, hair in locks with 3 or 4 lighter strands, clothes with folds and a collar. Of a person: the back of the hair first, then neck and shoulders, ears, face, the fringe over the face, brows, eyes.
- **Things and food**: from slightly above, so that the top is seen: an ellipse for what is round, a slanted side for a box. Show the thickness of an edge, what is inside, one drip or crumb, a shadow on the ground.
- **Places**: give them a frame, a rounded rectangle or a circle, and end every shape within it, since nothing is cut off. Three depths: what is far is pale and bluish, what is near is strong and large. Sky in 2 or 3 bands, one light, water with glints, something small that is alive or moves.

## 5. What this SVG can do

- \`path\`, \`circle\`, \`ellipse\`, \`rect\`, \`line\`, \`polygon\`, \`g\`, \`use\`, \`transform\`, \`opacity\`. No text, \`clipPath\`, \`mask\` or \`filter\`. A gradient becomes one color: lay two or three tones over one another.
- No background and no \`<svg>\` size are needed. Single quotes around attributes save escaping in JSON.
- It is shown about 90 pixels wide: a stroke under .5 or a detail under 1.2 units is lost.
- 40 to 90 shapes, with those of \`use\`. That is 2500 to 5000 characters. Fewer than 20 shapes or 7 tones is refused.
- Leave \`width\` out, unless a size was asked for.

## 6. Before you send it

Go through it by the numbers: Does each part touch or overlap what it belongs to? Do left and right mirror at the same height (x becomes 100 − x)? Is every light at the upper left and every shadow at the lower right? Has each large part its shadow, light and pattern? Can the page be seen between parts that should be closed? Is something written last that belongs behind? Put it right, then send it once.

To make one finer, or to change it, use \`change_drawing\` with a whole new \`svg\`.

## Two finished ones

Learn the way they are built, and do not copy them: draw what was asked for. Two more, a place and food, are in the files.

A flower, 75 shapes:

\`\`\`svg
${FLOWER}
\`\`\`

A kitten, 63 shapes:

\`\`\`svg
${CAT}
\`\`\`
`;

export const files = [
	{ path: "examples/lake-in-the-mountains.svg", text: LAKE },
	{ path: "examples/strawberry-cake.svg", text: CAKE },
];
