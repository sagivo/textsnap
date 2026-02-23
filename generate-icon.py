"""Generate a 22x22 template tray icon (pencil) as PNG for macOS menu bar."""
import struct
import zlib
import os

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
            px[y][x] = (0, 0, 0, a)

    def thick_line(x0, y0, x1, y1, thickness=1):
        steps = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(steps + 1):
            t = i / steps
            cx = int(x0 + (x1 - x0) * t)
            cy = int(y0 + (y1 - y0) * t)
            for dx in range(-thickness, thickness + 1):
                for dy in range(-thickness, thickness + 1):
                    put(cx + dx, cy + dy)

    if size == 44:
        # @2x version
        thick_line(32, 6, 10, 28, 2)
        # tip
        thick_line(8, 30, 6, 34, 1)
        put(5, 35); put(6, 35); put(5, 36)
        # eraser top
        thick_line(33, 5, 36, 8, 1)
        thick_line(34, 4, 37, 7, 1)
        # baseline
        for x in range(5, 39):
            put(x, 38)
            put(x, 39)
    else:
        # 1x version (22x22)
        thick_line(16, 3, 5, 14, 1)
        # tip
        put(4, 15); put(3, 16); put(3, 17)
        # eraser top
        put(17, 2); put(18, 3); put(17, 3); put(18, 2)
        # baseline
        for x in range(3, 19):
            put(x, 19)

    return px

os.makedirs('assets', exist_ok=True)

px1x = draw(22)
with open('assets/iconTemplate.png', 'wb') as f:
    f.write(create_png(22, 22, px1x))

px2x = draw(44)
with open('assets/iconTemplate@2x.png', 'wb') as f:
    f.write(create_png(44, 44, px2x))

print('Icons generated in assets/')
