"""Synthetic test files. CRC computed with Python zlib (independent of the app's implementation)."""
import zlib, struct, random, sys
out = sys.argv[1]
SIZE = 1024 * 1024
STORE = 0xFFFF0
def base():
    d = bytearray(b"\xff" * SIZE)
    hdr = b"\0EDC16C39\0SW:1037383736\0E2E-SYNTHETIC\0"
    d[0x100:0x100 + len(hdr)] = hdr
    rnd = random.Random(42)
    for i in range(0x1000, 0xFF000): d[i] = rnd.randrange(256)
    return d
def fix(d):
    struct.pack_into(">I", d, STORE, zlib.crc32(bytes(d[0:STORE])) & 0xffffffff); return d
ori = fix(base())
mod = bytearray(ori)
for i in range(0x40100, 0x40120): mod[i] = (mod[i] + 5) & 0xff
fix(mod)
similar = bytearray(ori)
for i in range(0x90000, 0x90020): similar[i] = 0x42      # another car: differs outside the maps
fix(similar)
wrongcal = bytearray(similar); wrongcal[0x40500] ^= 0xff; fix(wrongcal)   # base calibration differs
corrupt = bytearray(similar); corrupt[0x91000] ^= 0x01                    # checksum not fixed = bad read
noid = bytearray(random.Random(99).randbytes(SIZE))                      # non-uniform data, no identifiers: SW only in the file name
for name, data in [("EDC16C39_1037383736_ORI.bin", ori), ("EDC16C39_1037383736_ST1.bin", mod), ("car2_1037383736.bin", similar),
                   ("car3_wrongcal_1037383736.bin", wrongcal), ("car4_corrupt_1037383736.bin", corrupt), ("nameonly_1037383736.bin", noid)]:
    open(f"{out}/{name}", "wb").write(data)
print("ok")
