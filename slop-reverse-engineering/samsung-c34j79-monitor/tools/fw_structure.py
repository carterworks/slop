import sys, struct, math, hashlib
data = open(sys.argv[1],'rb').read()
n=len(data)
def ent(d):
    if not d: return 0
    from collections import Counter
    c=Counter(d); 
    return -sum((v/len(d))*math.log2(v/len(d)) for v in c.values())
print(f"size=0x{n:X} ({n})")
BANK=0x10000
print("\n=== per-64K-bank overview ===")
for i in range(0, n, BANK):
    b=data[i:i+BANK]
    head=b[:4].hex()
    ff=b.count(0xff); zz=b.count(0x00)
    print(f"bank {i//BANK:2d} @0x{i:06X} head={head} ent={ent(b):.2f} ff%={100*ff/len(b):5.1f} 00%={100*zz/len(b):5.1f}")
def find_all(hay, needle):
    o=0;res=[]
    while True:
        j=hay.find(needle,o)
        if j<0: break
        res.append(j); o=j+1
    return res
for magic in [b'DUALFW', b'ACK', b'\x55\x55\xaa\xaa', b'J7934', b'1007']:
    locs=find_all(data,magic)
    print(f"\nmagic {magic!r}: {len(locs)} hits: "+", ".join(f'0x{x:X}' for x in locs[:20]))
# compare halves and quarters for duplication (dual bank)
print("\n=== duplication check ===")
h=n//2
print("first-half == second-half:", data[:h]==data[h:])
for parts in (2,4,8,16):
    sz=n//parts
    hs=[hashlib.md5(data[i*sz:(i+1)*sz]).hexdigest()[:8] for i in range(parts)]
    print(f"{parts:2d} parts (0x{sz:X} each): "+" ".join(hs))
