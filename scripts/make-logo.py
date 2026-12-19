#!/usr/bin/env python3
"""
Generate the tasks4me mark at every size it is needed.

A checkmark and an exclamation point sharing one stroke: the tick's long arm
sweeps up and away, and the dot beneath it completes the "!". Done, and worth
your attention.

    ground  #28496B   deep Baltic blue
    tick    #EFF1F3   platinum, not pure white
    dot     #D8B4A0   desert sand

The dot is the only warm thing in the mark, which is what makes it read as a
mark of its own rather than an ornament on a checkmark. Both elements clear
their contrast floor against the ground with room to spare -- tick 8.2:1,
dot 4.9:1 -- which is why the "!" still reads at 20px in the menu bar.

Geometry derives from the golden ratio, so it holds at any size:

    mark height   H = S / phi        vertex at      H / phi
    stroke          H / phi^4        short arm      H / phi^2.9
    dot radius      stroke * 0.65    dot gap        H / phi^5 * 0.9
    lean            H * 0.26         bow            H * -0.14
    rotation        16 deg cw about the vertex
    tile corner     S / phi^3

Run:  python3 scripts/make-logo.py
"""
from PIL import Image, ImageDraw
import math, os

PHI = (1 + 5 ** 0.5) / 2
GROUND = '#28496B'
INK = '#EFF1F3'
DOT = '#D8B4A0'
ACCENT_LIGHT = '#336699'   # app UI accent, light theme
ACCENT_DARK = '#86BBD8'    # app UI accent, dark theme

LEAN, BOW, SHORT, ROT, DOTMUL = 0.26, -0.14, 2.9, 16, 0.65
SS = 3  # supersample; PIL has no native round-cap bezier stroke
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'build')

hx = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) + (255,)


def _quad(p0, p1, p2, n=300):
    return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
             (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1])
            for t in (i / n for i in range(n + 1))]


def _stamp(d, pts, w, c):
    r = w / 2
    for x, y in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=c)


def geo(s):
    """Everything the mark needs, in a square of side s."""
    H = s / PHI
    top = (s - H) / 2
    w = H / PHI ** 4
    cx = s / 2
    V = (cx, top + H / PHI)                 # vertex: foot of the tick
    T = (cx + H * LEAN, top)                # tip of the long arm
    mx, my = (V[0] + T[0]) / 2, (V[1] + T[1]) / 2
    dx, dy = T[0] - V[0], T[1] - V[1]
    L = (dx * dx + dy * dy) ** 0.5
    C = (mx + (-dy / L) * H * BOW, my + (dx / L) * H * BOW)
    Sp = (cx - H / PHI ** SHORT, V[1] - H / PHI ** (SHORT + 0.3))
    th = math.radians(ROT)
    co, si = math.cos(th), math.sin(th)
    rot = lambda p: (V[0] + (p[0] - V[0]) * co - (p[1] - V[1]) * si,
                     V[1] + (p[0] - V[0]) * si + (p[1] - V[1]) * co)
    dot_r = w * DOTMUL
    return {
        'radius': s / PHI ** 3, 'weight': w,
        'long': [rot(p) for p in _quad(V, C, T)],
        'short': [rot(p) for p in _quad(Sp, ((Sp[0] + V[0]) / 2, (Sp[1] + V[1]) / 2), V, 100)],
        'dot': (cx, V[1] + w / 2 + H / PHI ** 5 * 0.9 + dot_r), 'dotR': dot_r,
        'V': V, 'T': rot(T), 'Sp': rot(Sp), 'C': rot(C),
    }


def mark(S, ground=GROUND, ink=INK, dot=DOT, tile=True):
    s = S * SS
    g = geo(s)
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if tile:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=round(g['radius']), fill=hx(ground))
    _stamp(d, g['long'], g['weight'], hx(ink))
    _stamp(d, g['short'], g['weight'], hx(ink))
    x, y = g['dot']
    r = g['dotR']
    d.ellipse([x - r, y - r, x + r, y + r], fill=hx(dot))
    return im.resize((S, S), Image.LANCZOS)


def svg(size=24, ink=INK, dot=DOT):
    """The same geometry as an inline SVG, for the app's sign-in screen."""
    g = geo(float(size))
    f = lambda p: f'{p[0]:.2f} {p[1]:.2f}'
    d = f"M{f(g['Sp'])} L{f(g['V'])} Q{f(g['C'])} {f(g['T'])}"
    x, y = g['dot']
    return (f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 {size} {size}' fill='none' "
            f"stroke-linecap='round' stroke-linejoin='round'>"
            f"<path stroke='{ink}' stroke-width='{g['weight']:.2f}' d='{d}'/>"
            f"<circle cx='{x:.2f}' cy='{y:.2f}' r='{g['dotR']:.2f}' fill='{dot}'/></svg>")


if __name__ == '__main__':
    os.makedirs(os.path.join(OUT, 'logo'), exist_ok=True)
    mark(1024).save(os.path.join(OUT, 'icon.png'))
    for s in (1024, 512, 256, 120):
        mark(s).save(os.path.join(OUT, 'logo', f'logo-{s}.png'))
    # no tile, for the README and anywhere the square would just be a square
    mark(512, ink=ACCENT_LIGHT, tile=False).save(os.path.join(OUT, 'logo', 'mark-512.png'))
    print('wrote build/icon.png, build/logo/logo-*.png, build/logo/mark-512.png')
