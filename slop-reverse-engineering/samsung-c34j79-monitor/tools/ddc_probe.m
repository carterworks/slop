// ddc_probe — read-only DDC/CI probe for Apple Silicon (IOAVService private API).
// Enumerates VCP feature codes and the capability string of an external display
// over the DisplayPort AUX / I2C channel. NON-MUTATING: it only issues DDC/CI
// "Get VCP Feature" (0x01) and "Capabilities Request" (0xF3) transactions.
// It never issues "Set VCP Feature" (0x03), so it cannot change any monitor state.
//
// Based on the IOAVService framing used by waydabber/m1ddc (BSD-2-Clause).
//
// Build:  clang -fobjc-arc -o tools/ddc_probe tools/ddc_probe.m \
//               -framework Foundation -framework IOKit -framework CoreGraphics
//
// Usage:
//   ddc_probe get <hex-vcp>     print raw reply + parsed max/cur for one VCP code
//   ddc_probe scan              read all 0x00..0xFF VCP codes, list supported ones
//   ddc_probe caps              dump the DDC/CI capability string
@import Foundation;
@import IOKit;
@import CoreGraphics;

typedef CFTypeRef IOAVServiceRef;
extern IOAVServiceRef IOAVServiceCreateWithService(CFAllocatorRef allocator, io_service_t service);
extern IOReturn IOAVServiceReadI2C(IOAVServiceRef service, uint32_t chipAddress,
                                   uint32_t offset, void *out, uint32_t outSize);
extern IOReturn IOAVServiceWriteI2C(IOAVServiceRef service, uint32_t chipAddress,
                                    uint32_t dataAddress, void *in, uint32_t inSize);

// Bind to the single external display's DCPAVServiceProxy (Location == "External").
static IOAVServiceRef acquireExternalAV(void) {
    io_registry_entry_t root = IORegistryGetRootEntry(kIOMainPortDefault);
    io_iterator_t iter;
    if (IORegistryEntryCreateIterator(root, kIOServicePlane,
            kIORegistryIterateRecursively, &iter) != KERN_SUCCESS) return NULL;
    io_service_t svc;
    IOAVServiceRef found = NULL;
    while ((svc = IOIteratorNext(iter)) != MACH_PORT_NULL) {
        io_name_t name;
        IORegistryEntryGetName(svc, name);
        if (strcmp(name, "DCPAVServiceProxy") == 0) {
            CFStringRef loc = IORegistryEntrySearchCFProperty(svc, kIOServicePlane,
                CFSTR("Location"), kCFAllocatorDefault, kIORegistryIterateRecursively);
            if (loc && CFGetTypeID(loc) == CFStringGetTypeID() &&
                CFStringCompare(CFSTR("External"), loc, 0) == kCFCompareEqualTo) {
                found = IOAVServiceCreateWithService(kCFAllocatorDefault, svc);
            }
            if (loc) CFRelease(loc);
        }
        IOObjectRelease(svc);
        if (found) break;
    }
    IOObjectRelease(iter);
    return found;
}

#define SRC  0x51          // DDC/CI host source address
#define DEST 0x6E          // DDC/CI destination byte used in checksum

static IOAVServiceRef av;
static uint32_t CHIP = 0x37;   // DDC/CI 7-bit slave (0x37 direct, 0xB7 via MCDP29xx)

static UInt8 cksum(UInt8 *b, int n, UInt8 seed) {
    UInt8 c = seed;
    for (int i = 0; i < n; i++) c ^= b[i];
    return c;
}

// Get VCP Feature (opcode 0x01). Returns IOReturn; fills 12-byte reply.
static IOReturn getvcp(UInt8 vcp, UInt8 *reply) {
    UInt8 msg[4] = {0x82, 0x01, vcp, 0};
    msg[3] = DEST ^ msg[0] ^ msg[1] ^ msg[2];   // checksum over dest+payload
    memset(reply, 0, 12);
    IOReturn w = 0;
    for (int i = 0; i < 3; i++) { usleep(15000); w = IOAVServiceWriteI2C(av, CHIP, SRC, msg, 4); if (w) return w; }
    usleep(80000);
    return IOAVServiceReadI2C(av, CHIP, SRC, reply, 12);
}

// Capabilities Request (opcode 0xF3) at a byte offset. reply holds up to 64 bytes.
static IOReturn capsreq(UInt16 off, UInt8 *reply) {
    UInt8 msg[5] = {0x83, 0xF3, (UInt8)(off >> 8), (UInt8)(off & 0xFF), 0};
    msg[4] = DEST ^ msg[0] ^ msg[1] ^ msg[2] ^ msg[3];
    memset(reply, 0, 64);
    usleep(20000);
    IOReturn w = IOAVServiceWriteI2C(av, CHIP, SRC, msg, 5);
    if (w) return w;
    usleep(50000);
    return IOAVServiceReadI2C(av, CHIP, SRC, reply, 64);
}

static void hex(UInt8 *b, int n) { for (int i=0;i<n;i++) printf("%02x ", b[i]); }

int main(int argc, char **argv) {
    char *ce = getenv("DDC_CHIP");
    if (ce) CHIP = (uint32_t)strtol(ce, NULL, 16);
    av = acquireExternalAV();
    if (!av) { fprintf(stderr, "no external DCPAVServiceProxy found\n"); return 1; }
    if (argc < 2) { fprintf(stderr, "usage: ddc_probe get <hex> | scan | caps\n"); return 2; }

    if (!strcmp(argv[1], "rd") && argc == 5) {   // raw I2C read: rd <chip> <off> <len>
        uint32_t chip = (uint32_t)strtol(argv[2], NULL, 16);
        uint32_t off  = (uint32_t)strtol(argv[3], NULL, 16);
        int len = (int)strtol(argv[4], NULL, 0); if (len > 256) len = 256;
        UInt8 buf[256]; memset(buf, 0, sizeof buf);
        usleep(20000);
        IOReturn e = IOAVServiceReadI2C(av, chip, off, buf, len);
        printf("rd chip=%02x off=%02x len=%d ret=%d: ", chip, off, len, e);
        hex(buf, len); printf("\n");
        return 0;
    }
    if (!strcmp(argv[1], "get") && argc == 3) {
        UInt8 vcp = (UInt8)strtol(argv[2], NULL, 16);
        UInt8 r[12];
        IOReturn e = getvcp(vcp, r);
        printf("vcp %02x ret=%d raw: ", vcp, e); hex(r, 12);
        // reply: [0]=6E [1]=len [2]=02 [3]=result [4]=vcp [5]=type [6..7]=max [8..9]=cur
        int max = (r[6]<<8)|r[7], cur=(r[8]<<8)|r[9];
        printf(" | result=%02x type=%02x max=%d cur=%d\n", r[3], r[5], max, cur);
        return 0;
    }
    if (!strcmp(argv[1], "scan")) {
        printf("# VCP feature scan (result byte 0x00 = supported)\n");
        for (int v = 0; v <= 0xFF; v++) {
            UInt8 r[12];
            if (getvcp((UInt8)v, r)) continue;
            // r[3]==0 => supported & no error; r[3]==1 => unsupported opcode
            int max=(r[6]<<8)|r[7], cur=(r[8]<<8)|r[9];
            const char *tag = (r[3]==0 && r[2]==0x02) ? "OK " : (r[3]==1?"unsup":"?  ");
            printf("%02x %s type=%02x max=%5d cur=%5d  raw=", v, tag, r[5], max, cur);
            hex(r, 11); printf("\n");
        }
        return 0;
    }
    if (!strcmp(argv[1], "caps")) {
        NSMutableString *s = [NSMutableString string];
        for (UInt16 off = 0; off < 4096; off += 32) {
            UInt8 r[64];
            if (capsreq(off, r)) { fprintf(stderr,"read err @%u\n", off); break; }
            // reply: [0]=6E [1]=len(0x80|n) [2]=E3 [3..4]=offset [5..]=text [last]=cksum
            int len = r[1] & 0x7F;               // total payload bytes after [1]
            int textlen = len - 3;               // minus opcode + 2 offset bytes
            if (textlen <= 0) break;
            for (int i = 0; i < textlen && (5+i) < 64; i++)
                [s appendFormat:@"%c", r[5+i]];
            if (textlen < 32) break;
        }
        printf("%s\n", s.UTF8String ?: "(empty)");
        return 0;
    }
    fprintf(stderr, "unknown command\n"); return 2;
}
