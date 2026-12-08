"""Recreate small synthetic image fixtures; needs Pillow, never used by the app."""
from pathlib import Path
from PIL import Image, ImageDraw

target = Path(__file__).resolve().parent.parent / 'tests' / 'fixtures'
target.mkdir(parents=True, exist_ok=True)

def picture(width, height, label):
    image = Image.new('RGB', (width, height), '#173851')
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width // 2, height // 2), fill='#cf394c')
    draw.rectangle((width // 2, 0, width, height // 2), fill='#e6c47f')
    draw.rectangle((0, height // 2, width // 2, height), fill='#378c79')
    draw.rectangle((width // 2, height // 2, width, height), fill='#3c6db3')
    draw.text((width // 4, height // 4), label, fill='white', font_size=max(20, width // 22))
    return image

picture(1200, 800, 'LANDSCAPE').save(target / 'photo1-landscape.jpg', quality=85)
picture(800, 1200, 'PORTRAIT').save(target / 'photo2-portrait.jpg', quality=85)
exif = Image.Exif()
exif[274] = 6
picture(1200, 800, 'EXIF ROTATE 90 CW').save(target / 'photo3-exif6.jpg', quality=85, exif=exif)
alpha = Image.new('RGBA', (400, 300))
ImageDraw.Draw(alpha).rectangle((100, 75, 300, 225), fill='#cf394c')
alpha.save(target / 'photo4-alpha.png')
picture(4096, 3072, 'LARGE ORIGINAL').save(target / 'photo5-large.jpg', quality=80)
picture(900, 900, 'SQUARE').save(target / 'photo10-square.webp', quality=85)
(target / 'broken.jpg').write_bytes(b'not a valid image')
frames = [picture(100, 80, '1'), picture(100, 80, '2')]
frames[0].save(target / 'animated.webp', save_all=True, append_images=frames[1:], duration=200, loop=0)
frames[0].save(target / 'animated.png', save_all=True, append_images=frames[1:], duration=200, loop=0)
frames[0].save(target / 'unsupported.gif', save_all=True, append_images=frames[1:], duration=200, loop=0)
print(f'Generated {len(list(target.glob("*.*")))} fixtures in {target}')
