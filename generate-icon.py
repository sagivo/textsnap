"""Generate tray and app icons as PNG files."""
import struct
import zlib
import os
import platform
import subprocess

def create_png(width, height, pixels):
    def chunk(chunk_type, data):
        c = chunk_type + data
        crc = zlib.crc32(c) & 0xFFFFFFFF
        return struct.pack('>I', len(data)) + c + struct.pack('>I', crc)

    raw = b''
    for y in range(height):
        raw += b'\x00'
        for x in range(width):
            raw += bytes(pixels[y][x])

    return (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0))
        + chunk(b'IDAT', zlib.compress(raw, 9))
        + chunk(b'IEND', b'')
    )

def draw(size):
    px = [[(0, 0, 0, 0)] * size for _ in range(size)]

    def put(x, y, a=255):
        if 0 <= x < size and 0 <= y < size:
            px[y][x] = (255, 255, 255, a)

    def line(x0, y0, x1, y1, thickness=1):
        steps = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(steps + 1):
            t = i / steps
            cx = int(round(x0 + (x1 - x0) * t))
            cy = int(round(y0 + (y1 - y0) * t))
            for dx in range(-thickness, thickness + 1):
                for dy in range(-thickness, thickness + 1):
                    put(cx + dx, cy + dy)

    s = size / 22
    r = lambda v: int(round(v))

    def sparkle(ncx, ncy, nr):
        cix = r(ncx * s)
        ciy = r(ncy * s)
        rad = nr * s
        ri = int(rad) + 1
        exp = 2.0 / 3.0
        thr = rad ** exp
        for yy in range(-ri, ri + 1):
            for xx in range(-ri, ri + 1):
                if (abs(xx) ** exp + abs(yy) ** exp) <= thr:
                    put(cix + xx, ciy + yy)

    t_text = max(0, r(0.55 * s))

    # Lines of text.
    line(r(3 * s), r(12.5 * s), r(12 * s), r(12.5 * s), t_text)
    line(r(3 * s), r(16 * s), r(14 * s), r(16 * s), t_text)
    line(r(3 * s), r(19.5 * s), r(9 * s), r(19.5 * s), t_text)
    # Magic sparkle.
    sparkle(15.5, 6.5, 5.4)

    return px

def draw_app_icon(size):
    px = [[(0, 0, 0, 0)] * size for _ in range(size)]

    def put(x, y, rgba):
        if 0 <= x < size and 0 <= y < size:
            px[y][x] = rgba

    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    radius = size * 0.46
    corner = size * 0.22

    for y in range(size):
        for x in range(size):
            dx = abs(x - cx)
            dy = abs(y - cy)

            # Rounded-square mask.
            if dx > radius or dy > radius:
                continue
            if dx > radius - corner and dy > radius - corner:
                qx = dx - (radius - corner)
                qy = dy - (radius - corner)
                if qx * qx + qy * qy > corner * corner:
                    continue

            # Diagonal brand gradient: purple -> magenta -> pink
            # (matches the website's --grad-a / --grad-b / --grad-c).
            t = (x + y) / (2.0 * (size - 1))
            if t < 0.5:
                f = t / 0.5
                r = int(107 + (196 - 107) * f)
                g = int(91 + (75 - 91) * f)
                b = int(255 + (255 - 255) * f)
            else:
                f = (t - 0.5) / 0.5
                r = int(196 + (255 - 196) * f)
                g = int(75 + (91 - 75) * f)
                b = int(255 + (168 - 255) * f)
            put(x, y, (r, g, b, 255))

    def thick_line(nx0, ny0, nx1, ny1, thickness, rgba):
        x0 = nx0 * size
        y0 = ny0 * size
        x1 = nx1 * size
        y1 = ny1 * size
        steps = int(max(abs(x1 - x0), abs(y1 - y0), 1))
        thick = max(1, int(round(thickness * size)))
        for i in range(steps + 1):
            t = i / steps
            cxp = int(round(x0 + (x1 - x0) * t))
            cyp = int(round(y0 + (y1 - y0) * t))
            for yy in range(-thick, thick + 1):
                for xx in range(-thick, thick + 1):
                    if xx * xx + yy * yy <= thick * thick:
                        put(cxp + xx, cyp + yy, rgba)

    white = (255, 255, 255, 255)

    def fill_sparkle(nx, ny, nr):
        # Four-point sparkle (astroid): |x|^(2/3) + |y|^(2/3) <= r^(2/3).
        cix = int(round(nx * size))
        ciy = int(round(ny * size))
        rad = nr * size
        ri = int(rad) + 1
        exp = 2.0 / 3.0
        thr = rad ** exp
        for yy in range(-ri, ri + 1):
            for xx in range(-ri, ri + 1):
                if (abs(xx) ** exp + abs(yy) ** exp) <= thr:
                    put(cix + xx, ciy + yy, white)

    # Lines of text (the thing it improves).
    thick_line(0.23, 0.55, 0.57, 0.55, 0.026, white)
    thick_line(0.23, 0.68, 0.65, 0.68, 0.026, white)
    thick_line(0.23, 0.81, 0.46, 0.81, 0.026, white)

    # Magic sparkle "snap" + two bits of fairy dust.
    fill_sparkle(0.64, 0.31, 0.20)
    fill_sparkle(0.85, 0.52, 0.066)
    fill_sparkle(0.83, 0.15, 0.042)

    return px

os.makedirs('assets', exist_ok=True)

px1x = draw(22)
with open('assets/iconTemplate.png', 'wb') as f:
    f.write(create_png(22, 22, px1x))

px2x = draw(44)
with open('assets/iconTemplate@2x.png', 'wb') as f:
    f.write(create_png(44, 44, px2x))

app_px = draw_app_icon(512)
app_png = create_png(512, 512, app_px)
with open('assets/app-icon.png', 'wb') as f:
    f.write(app_png)

# Keep the website logo/favicon in sync with the app icon.
if os.path.isdir('website'):
    with open(os.path.join('website', 'app-icon.png'), 'wb') as f:
        f.write(app_png)

if os.environ.get('ICON_PREVIEW'):
    # Composite the (white-on-transparent) tray glyph onto a dark + light swatch
    # so the monochrome menu-bar mark can be inspected visually.
    def composite(glyph, bg):
        out = []
        for row in glyph:
            orow = []
            for (rr, gg, bb, aa) in row:
                a = aa / 255.0
                orow.append((
                    int(rr * a + bg[0] * (1 - a)),
                    int(gg * a + bg[1] * (1 - a)),
                    int(bb * a + bg[2] * (1 - a)),
                    255,
                ))
            out.append(orow)
        return out

    preview = draw(176)
    with open('assets/_tray-preview-dark.png', 'wb') as f:
        f.write(create_png(176, 176, composite(preview, (32, 33, 36))))
    with open('assets/_tray-preview-light.png', 'wb') as f:
        f.write(create_png(176, 176, composite(preview, (235, 235, 235))))

def generate_icns_from_png():
    if platform.system() != 'Darwin':
        return False

    iconset_dir = os.path.join('assets', 'app.iconset')
    src_png = os.path.join('assets', 'app-icon.png')
    icns_out = os.path.join('assets', 'app-icon.icns')
    os.makedirs(iconset_dir, exist_ok=True)

    sizes = [
        (16, 'icon_16x16.png'),
        (32, 'icon_16x16@2x.png'),
        (32, 'icon_32x32.png'),
        (64, 'icon_32x32@2x.png'),
        (128, 'icon_128x128.png'),
        (256, 'icon_128x128@2x.png'),
        (256, 'icon_256x256.png'),
        (512, 'icon_256x256@2x.png'),
        (512, 'icon_512x512.png'),
    ]

    for size, name in sizes:
        out_path = os.path.join(iconset_dir, name)
        subprocess.run(
            ['sips', '-z', str(size), str(size), src_png, '--out', out_path],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    subprocess.run(
        ['cp', src_png, os.path.join(iconset_dir, 'icon_512x512@2x.png')],
        check=True,
    )
    subprocess.run(
        ['iconutil', '-c', 'icns', iconset_dir, '-o', icns_out],
        check=True,
    )
    return True

did_generate_icns = False
try:
    did_generate_icns = generate_icns_from_png()
except Exception as exc:
    print(f'Warning: failed to generate app-icon.icns ({exc})')

if did_generate_icns:
    print('Icons generated in assets/ (tray + app-icon.png + app-icon.icns)')
else:
    print('Icons generated in assets/ (tray + app-icon.png)')
