#!/usr/bin/env python3
"""Render every application icon from assets/icon.svg. Requires cairosvg and Pillow."""
from pathlib import Path
import cairosvg
from PIL import Image
root = Path(__file__).resolve().parent.parent
source = root / 'assets' / 'icon.svg'
for size in (16, 24, 32, 48, 64, 128, 256, 512):
    target = root / 'assets' / 'icons' / f'{size}x{size}' / 'clarune.png'
    target.parent.mkdir(parents=True, exist_ok=True)
    cairosvg.svg2png(url=str(source), write_to=str(target), output_width=size, output_height=size)
(root / 'assets' / 'icon.png').write_bytes((root / 'assets/icons/512x512/clarune.png').read_bytes())
Image.open(root / 'assets/icon.png').save(root / 'assets/icon.ico', sizes=[(n,n) for n in (16,24,32,48,64,128,256)])
print('Generated SVG-consistent PNG sizes and ICO.')
