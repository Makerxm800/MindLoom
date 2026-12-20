#!/usr/bin/env python3
"""Compose the 1:1 README hero (1600x1600) from the real chat screenshot.
Usage: python3 tools/make-hero.py [chat.png] [hero.png]"""
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = __file__.rsplit('/tools/', 1)[0]
chat_path = sys.argv[1] if len(sys.argv) > 1 else ROOT + '/docs/screenshots/chat.png'
out_path = sys.argv[2] if len(sys.argv) > 2 else ROOT + '/docs/screenshots/hero.png'

W = H = 1600
# Vertical dark gradient matching the app theme.
img = Image.new('RGB', (W, H))
top, bottom = (16, 14, 52), (8, 24, 66)
for y in range(H):
    t = y / H
    img.paste(tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)), (0, y, W, y + 1))
draw = ImageDraw.Draw(img)

icon = Image.open(ROOT + '/assets/icon.png').convert('RGBA').resize((240, 240), Image.LANCZOS)
img.paste(icon, ((W - 240) // 2, 70), icon)

bold = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
regular = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
title_font = ImageFont.truetype(bold, 150)
sub_font = ImageFont.truetype(regular, 54)
title = 'MindLoom'
sub = 'Free local AI. No API key. No account.'
for text, font, y, fill in [(title, title_font, 350, (255, 255, 255)),
                            (sub, sub_font, 535, (196, 202, 240))]:
    box = draw.textbbox((0, 0), text, font=font)
    draw.text(((W - (box[2] - box[0])) / 2 - box[0], y), text, font=font, fill=fill)

# Chat screenshot with rounded corners + soft shadow.
chat = Image.open(chat_path).convert('RGB')
target_w = 1340
target_h = int(chat.height * target_w / chat.width)
chat = chat.resize((target_w, target_h), Image.LANCZOS)
x, y = (W - target_w) // 2, 660
shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle([x, y + 14, x + target_w, y + target_h + 14], 26, fill=(0, 0, 0, 160))
img.paste(Image.alpha_composite(img.convert('RGBA'), shadow.filter(ImageFilter.GaussianBlur(24))).convert('RGB'), (0, 0))
mask = Image.new('L', (target_w, target_h), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, target_w, target_h], 26, fill=255)
img.paste(chat, (x, y), mask)
ImageDraw.Draw(img).rounded_rectangle([x, y, x + target_w - 1, y + target_h - 1], 26, outline=(70, 76, 140), width=2)

img.save(out_path)
print('hero written', out_path, img.size)
