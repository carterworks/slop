import sys, struct
data = open(sys.argv[1],'rb').read()
target = 0x1CB6
n = len(data)
print(f"size={n} (0x{n:X})")

def crc16_ccitt(d, init=0xFFFF, poly=0x1021):
    c=init
    for b in d:
        c^=b<<8
        for _ in range(8):
            c=((c<<1)^poly)&0xFFFF if c&0x8000 else (c<<1)&0xFFFF
    return c
def crc16_xmodem(d): return crc16_ccitt(d,0x0000)
def crc16_modbus(d):
    c=0xFFFF
    for b in d:
        c^=b
        for _ in range(8):
            c=(c>>1)^0xA001 if c&1 else c>>1
    return c
def crc16_ibm(d):
    c=0x0000
    for b in d:
        c^=b
        for _ in range(8):
            c=(c>>1)^0xA001 if c&1 else c>>1
    return c

# try over full file and file minus last 2/4 bytes and various ranges
ranges = {
 'full': data,
 'minus2': data[:-2],
 'minus4': data[:-4],
 'from0x100': data[0x100:],
 'from0x100_minus2': data[0x100:-2],
}
sum8 = lambda d: sum(d)&0xFFFF
sum8_32 = lambda d: sum(d)&0xFFFFFFFF
def sum16le(d):
    s=0
    for i in range(0,len(d)-1,2): s+=struct.unpack_from('<H',d,i)[0]
    return s&0xFFFF
def sum16be(d):
    s=0
    for i in range(0,len(d)-1,2): s+=struct.unpack_from('>H',d,i)[0]
    return s&0xFFFF
def xor16le(d):
    s=0
    for i in range(0,len(d)-1,2): s^=struct.unpack_from('<H',d,i)[0]
    return s

algos = {'sum8&FFFF':sum8,'crc16ccitt':crc16_ccitt,'crc16xmodem':crc16_xmodem,
 'crc16modbus':crc16_modbus,'crc16ibm':crc16_ibm,'sum16le':sum16le,'sum16be':sum16be,'xor16le':xor16le}
print(f"target=0x{target:04X}")
for rn,rd in ranges.items():
    for an,af in algos.items():
        v=af(rd)
        hit=' <==MATCH' if v==target else ''
        if hit: print(f"  {rn:18} {an:12} = 0x{v:04X}{hit}")
# also print negative/twos complement sum
for rn,rd in ranges.items():
    v=(-sum(rd))&0xFFFF
    if v==target: print(f"  {rn} negsum8 = 0x{v:04X} <==MATCH")
print("done scanning (only matches shown above; if none, no simple match)")
