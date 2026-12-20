#!/usr/bin/env python3
"""Generate MindLoom icons (woven loops + spark) as PNG/ICO/ICNS from drawing code.
The SVG source of the same design lives in assets/icon.svg."""
import math
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw_icon(size=S):
    scale = size / S
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # diagonal gradient background
    grad = Image.new("RGB", (size, size))
    px = grad.load()
    c1, c2, c3 = (109, 74, 255), (67, 56, 202), (14, 165, 233)
    for y in range(size):
        for x in range(0, size, 4):
            t = (x + y) / (2 * size)
            col = lerp(c1, c2, t * 2) if t < 0.5 else lerp(c2, c3, (t - 0.5) * 2)
            for dx in range(4):
                if x + dx < size:
                    px[x + dx, y] = col
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    r = int(220 * scale)
    md.rounded_rectangle([int(32 * scale), int(32 * scale), size - int(32 * scale), size - int(32 * scale)], radius=r, fill=255)
    img.paste(grad, (0, 0), mask)
    # woven thread loops (MindLoom motif): three rotated ellipses interlacing
    for angle in (0, 60, 120):
        layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        cx, cy = size // 2, int(540 * scale)
        rx, ry = int(310 * scale), int(165 * scale)
        ld.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], outline=(255, 255, 255, 240), width=max(2, int(36 * scale)))
        layer = layer.rotate(angle, center=(cx, cy), resample=Image.BICUBIC)
        img.alpha_composite(layer)
    d = ImageDraw.Draw(img)
    # amber spark at top-right
    sx, sy, outer, inner = 770 * scale, 300 * scale, 160 * scale, 50 * scale
    pts = []
    for i in range(8):
        ang = math.pi / 2 + i * math.pi / 4
        rr = outer if i % 2 == 0 else inner
        pts.append((sx + rr * math.cos(ang), sy - rr * math.sin(ang)))
    d.polygon(pts, fill=(245, 158, 11, 255))
    pts2 = [(sx + (p[0] - sx) * 0.55, sy + (p[1] - sy) * 0.55) for p in pts]
    d.polygon(pts2, fill=(253, 230, 138, 255))
    d.ellipse([512 * scale - 34 * scale, 540 * scale - 34 * scale, 512 * scale + 34 * scale, 540 * scale + 34 * scale], fill=(255, 255, 255, 255))
    return img


def main():
    icon = draw_icon(1024)
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    icon.save(os.path.join(ROOT, "build", "icon.png"))
    icon.resize((512, 512), Image.LANCZOS).save(os.path.join(ROOT, "assets", "icon.png"))
    for s in (16, 32, 48, 64, 128, 256):
        icon.resize((s, s), Image.LANCZOS).save(os.path.join(ROOT, "assets", f"icon-{s}.png"))
    icon.save(os.path.join(ROOT, "build", "icon.ico"),
              sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    try:
        icon.save(os.path.join(ROOT, "build", "icon.icns"))
        print("icns written")
    except Exception as e:  # electron-builder can derive it from icon.png on macOS CI
        print("icns skipped:", e)
    print("icons done")


if __name__ == "__main__":
    main()
