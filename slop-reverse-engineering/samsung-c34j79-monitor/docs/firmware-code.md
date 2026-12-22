# Firmware code-level analysis (radare2 / 8051 disassembly)

Target: `extracted/m-J7934CGAA-1007.4[1CB6].Bin`, 1 MiB, 8051/MCS-51, 16 code banks of
0x10000 bytes (bank *N* = file offset `N*0x10000`). All addresses below are **file
offsets**, which for a bank-relative address `a` in bank *N* means `file = N*0x10000 + a`.
This is the backing evidence for the summaries in `docs/hidden-features.md`,
`docs/security.md`, `docs/update-protocol.md` and `docs/firmware-format.md`.

Method: `nix run nixpkgs#radare2 -- -a 8051 -q -c '<cmds>' <file>`, manual opcode
tracing (no auto-analysis was reliable across bank boundaries), and raw hex search
(`/x`) for immediate-operand patterns. Read-only; the binary was never modified.

Confidence is called out per section — some findings are fully traced instruction by
instruction, others are structural/circumstantial and are flagged as such rather than
asserted.

**Independent cross-validation:** the concrete claims here were re-checked against the
raw image bytes: RDID `74 9F F0` @0x68F34, WREN `74 06 F0` @0x68D06, Sector-Erase
`74 20 F0` @0x6A6C6, erase-counter `90 07 59 E0 04 F0` @0x6A6D7, serial ISR
`C0 E0 C0 83` @0x389A, and the `0xB4C50` pointer table decoding to index 9 =
"Service Function" — all confirmed. One fix applied: the reset `+0x006` `LCALL` target
is `0xB604` (bytes `12 B6 04`), not `0x04B6`.

---

## 1. Service Function (factory) menu — PARTIAL / low-medium confidence

**What was found:** the string "Service Function" (file `0xB49C6`, bank 11) sits
inside a shared OSD string pool together with entries that are unambiguously the
four visible OSD languages:

| File offset | In-bank offset | String |
|---|---|---|
| 0xB4900 | 0x4900 | *(empty/unused)* |
| 0xB498A | 0x498A | `On` |
| 0xB498D | 0x498D | `Off` |
| 0xB4991 | 0x4991 | `Hr` |
| 0xB4994 | 0x4994 | `TEST GOOD` |
| 0xB499E | 0x499E | `English  ` |
| 0xB49A8 | 0x49A8 | `Korean  ` |
| 0xB49B1 | 0x49B1 | `Chinese  ` |
| 0xB49BB | 0x49BB | `Japanese  ` |
| **0xB49C6** | **0x49C6** | **`Service Function `** |
| 0xB49D8 | 0x49D8 | `Auto Auto       :` |
| 0xB49EA | 0x49EA | `HotPlug Time    :` |

These strings are addressed by a 16-bit little-endian pointer table at file
`0xB4C50` (bank offset `0x4C50`, immediately after a `DMI  EQ    :` label at
`0xB4C40`):

```
0xB4C50: 00 49  8A 49  8D 49  91 49  94 49  9E 49  A8 49  B1 49
0xB4C60: BB 49  C6 49  D8 49  EA 49  FC 4A  0E 4A  19 4A  2B 4A
0xB4C70: 3D 4A  4F 4A  61 4A  6E 4A  7B 4A  86 4A  98 4A  AA 4A
```

Decoded as little-endian words these are exactly `0x4900, 0x498A, 0x498D, 0x4991,
0x4994, 0x499E, 0x49A8, 0x49B1, 0x49BB, 0x49C6, 0x49D8, 0x49EA, …` — i.e. **index 9**
(0-based) of this pointer array is `0x49C6` = "Service Function", sitting
*immediately after* the four normal language names at indices 5–8 (English, Korean,
Chinese, Japanese). This is the layout signature of the well-known Samsung trick
where the language-select list is walked with an off-by-one/extended count so a 5th,
normally-hidden "language" entry enters the factory menu instead of changing the OSD
language.

**What was *not* established (be skeptical of any claim otherwise):** the exact
code that walks this table, the bound/count check that normally limits the visible
list to 4 entries, and — critically — **the physical key sequence** that causes the
extended (5-item) walk to run. Bank 11 (`0xB0000`–`0xBFFFF`) appears to be almost
entirely a shared string/lookup-table resource bank: the region immediately
surrounding the pointer table (`0xB4800`–`0xB4900`) disassembles as mostly `00`
padding, not code, and an exhaustive search for a direct `MOV DPTR,#0x4C50` (or any
literal load of `0x4900`/`0x49C6`/etc.) anywhere in the 1 MiB image returned **zero
hits** — the renderer that consumes this table must live in a different bank and
reach bank 11 through some indirect/cross-bank calling convention that this pass did
not resolve. Concretely: `/x 904c50` (immediate DPTR load of the table address) and
`/x 9049c6` (immediate DPTR load of the string address) both return no matches
anywhere in the file.

A generic "Key Repeat Time" OSD string exists at `0xB62C3` (bank 11) but is a normal
user-facing key-repeat-speed setting, not evidence of the trigger mechanism.

**Bottom line for this goal:** strong *structural* evidence that "Service Function"
is a hidden 5th item appended to the 4-language OSD list (consistent with a classic
"select the invisible 5th language" unlock), but the exact button/press-count/timing
condition could not be recovered from static analysis in this pass. Treat the
`docs/hidden-features.md` "how to reach it" note as **unconfirmed** pending further
cross-bank tracing (next step: find the bank that builds the OSD `Setup > Language`
screen and how it indexes into `0xB4C50`).

---

## 2. SPI-NOR flash driver (bank 6, file `0x60000`–`0x6FFFF`) — high confidence

### JEDEC RDID (0x9F) — manufacturer/device ID probe

At file `0x68F34` (bank offset `0x8F34`):

```
0x68F1D  90 07 57        mov dptr,#0x0757
0x68F20  74 01 F0        mov a,#1   ; movx @dptr,a      ; XDATA[0x757]=1
0x68F23  A3              inc dptr
0x68F24  EA F0           mov a,r2   ; movx @dptr,a      ; XDATA[0x758]=r2
0x68F26  A3              inc dptr
0x68F27  E9 F0           mov a,r1   ; movx @dptr,a      ; XDATA[0x759]=r1
0x68F29  90 07 47        mov dptr,#0x0747
0x68F2C  74 01 F0        mov a,#1   ; movx @dptr,a      ; XDATA[0x747]=1
0x68F2F  A3              inc dptr
0x68F30  74 03 F0        mov a,#3   ; movx @dptr,a      ; XDATA[0x748]=3
0x68F33  A3              inc dptr
0x68F34  74 9F F0        mov a,#0x9F ; movx @dptr,a     ; XDATA[0x749]=0x9F  <- RDID opcode
0x68F37  7B 01 7A 07 79 47   mov r3,#1 / r2,#7 / r1,#0x47   ; {r3:r2:r1} = 01:07:47 (== &0x0747 as a far pointer)
0x68F3D  90 07 60        mov dptr,#0x0760
0x68F40  74 01 F0        mov a,#1   ; movx @dptr,a      ; XDATA[0x760]=1  (start/trigger bit)
0x68F43  7D 02           mov r5,#2                       ; sub-command = 2 ("read N status/ID bytes"?)
0x68F45  12 00 13        lcall 0x0013                     ; common "execute SPI transaction" dispatcher
0x68F48  90 07 4A        mov dptr,#0x074A
0x68F4B  E0 FF           movx a,@dptr ; mov r7,a          ; r7 = XDATA[0x74A] (1st response byte)
0x68F4D  B4 FF 0A        cjne a,#0xFF,0x8F5A               ; not 0xFF -> real ID byte, go check vendor
0x68F50  A3 E0           inc dptr ; movx a,@dptr           ; XDATA[0x74B] (2nd response byte)
0x68F52  B4 FF 05        cjne a,#0xFF,0x8F5A
0x68F55  A3 E0 F4 60 CF  inc dptr; movx a,@dptr; cpl a; jz 0x8F29   ; 3rd byte also 0xFF -> "no flash" path
0x68F5A  EF 64 EF 60 03  mov a,r7 ; xrl a,#0xEF ; jz 0x8F62          ; compare 1st ID byte to 0xEF ("Winbond")
```

This is a textbook RDID (`0x9F`) probe: issue the command, read back three ID bytes,
treat `FF FF FF` as "no device present," and specifically test for `0xEF` (Winbond's
JEDEC manufacturer ID) — which lines up exactly with the vendor-name lookup table
already known at `0x6A7A4` (`PMC`, `MXIC`, `SST`, `WINB`, `AMIC`, `EON`, `FUDA`,
`ESMT`).

### Write-Enable (0x06)

At file `0x68D06` (bank offset `0x8D06`), inside a routine starting `0x68CFF`:

```
0x68CFF  90 07 96        mov dptr,#0x0796
0x68D02  74 01 F0        mov a,#1 ; movx @dptr,a   ; XDATA[0x796]=1
0x68D05  A3              inc dptr
0x68D06  74 06 F0        mov a,#6 ; movx @dptr,a   ; XDATA[0x797]=6   <- WREN opcode (0x06)
0x68D09  A3              inc dptr
0x68D0A  74 80 F0        mov a,#0x80 ; movx @dptr,a ; XDATA[0x798]=0x80
0x68D0D  74 2E           mov a,#0x2E
0x68D0F  A3 F0           inc dptr ; movx @dptr,a    ; XDATA[0x799]=0x2E
0x68D11  7B 00 7A 00 79 22  mov r3,#0/r2,#0/r1,#0x22
0x68D17  90 07 93 ...    mov dptr,#0x0793 ; write r3,r2,r1 to 0x793/0x794/0x795
0x68D22  E4              clr a
0x68D23  90 07 9A F0     mov dptr,#0x079A ; movx @dptr,a   ; XDATA[0x79A]=0
0x68D27  90 07 99 E0     mov dptr,#0x0799 ; movx a,@dptr   ; read back
0x68D2A  13 13 54 3F FF  rrc a; rrc a; anl a,#0x3F; mov r7,a
0x68D2F  A3 E0 FE        inc dptr; movx a,@dptr; mov r6,a
0x68D33  C3 9F 40 03     clr c; subb a,r7; jc 0x8D3A
0x68D37  02 45 F9        ljmp 0x45F9                        ; error / abort path
```

### Sector-Erase (0x20, 4 KB)

At file `0x6A6C6` (bank offset `0xA6C6`):

```
0x6A6B8  90 07 96        mov dptr,#0x0796
0x6A6BB  E4 F0           clr a ; movx @dptr,a     ; XDATA[0x796]=0
0x6A6BD  A3 74 00 F0     inc dptr; mov a,#0; movx @dptr,a   ; XDATA[0x797]=0
0x6A6C1  A3 74 22 F0     inc dptr; mov a,#0x22; movx @dptr,a ; XDATA[0x798]=0x22
0x6A6C5  A3              inc dptr
0x6A6C6  74 20 F0        mov a,#0x20 ; movx @dptr,a          ; XDATA[0x799]=0x20  <- ERASE opcode (4KB sector erase)
0x6A6C9  12 44 FC        lcall 0x44FC                        ; "execute" dispatcher (trampoline: AJMP 0x40F0)
0x6A6CC  90 07 5A E0 04 F0   mov dptr,#0x075A; movx a,@dptr; inc a; movx @dptr,a   ; increment a byte at 0x75A
0x6A6D2  60 03           jz 0x6A6D7
0x6A6D4  02 5E 27        ljmp 0x5E27                          ; done path
0x6A6D7  90 07 59 E0 04 F0 02 5E 27   mov dptr,#0x0759; read/inc/write-back; ljmp 0x5E27
```

Immediately after the erase completes, code reads-increments-writes-back a byte at
XDATA `0x0759` (and a related one at `0x075A`) — this is the strongest candidate for
the Service-menu **`FlashEraseTimes`** counter (a plain RAM/EEPROM-shadowed byte
incremented once per erase call, not a cryptographic or checksummed value).

### What was *not* pinned down

- **Erase granularity:** only opcode `0x20` (4 KB sector erase) was found emitted
  this way. A strict search for the same "immediate load then `MOVX @DPTR,A`" pattern
  for `0x52`, `0xD8`, `0xC7` (32 KB/64 KB block erase, chip erase) and `0xAB`
  (release power-down) in bank 6 returned **zero hits** — the firmware appears to
  erase only in 4 KB units.
- **Page-Program (0x02):** the raw immediate byte `0x02` is extremely common in
  generic 8051 arithmetic (37 raw hits for the "`mov a,#2`; `movx @dptr,a`" byte
  pattern in bank 6 alone), and a specific Page-Program call site distinct from
  ordinary code could not be isolated with confidence in the time available.
- **Register semantics:** command bytes are staged into two small XDATA "descriptor"
  regions rather than one fixed SFR — `0x0747`–`0x074B` for short read-style
  transactions (RDID/status) and `0x0793`–`0x079B` for write-style transactions that
  need a 24-bit target address (WREN, Sector-Erase). Both are drained by common
  helper routines reached via `LCALL 0x0013` / `LCALL 0x44FC` (which itself
  trampolines via `AJMP 0x40F0`) and further callees at `0x3D6F`, `0xBC2B`, `0x45B6`,
  `0xC6D2` — these were not further decompiled, so the actual bit-level SPI clocking
  (bit-banged GPIO vs. a hardware SPI SFR block) was not confirmed. Note also that
  `LCALL 0x0013` targets the address that is architecturally the 8051's hardware
  **external-interrupt-1 vector** — it is seemingly repurposed here as an ordinary
  subroutine entry (INT1 apparently unused by this firmware); flagged, not fully
  explained.

---

## 3. USB firmware-update routine (bank 6 USB/FAT stack + bank 11 OSD strings)

### What was found

- FAT/USB host debug strings in bank 6 confirm the reachable surface: FAT BPB OEM
  tag `MSDOS5.0` at file `0x6BC08`; USB host-controller debug logging `USBSTS %08lX`
  at `0x6A70A`, `HC SendPort TERM %BX, temp_addr_02 %08X` at `0x6A6DE`, and
  `D_GET(STATUS,pd) [%08lX]` at `0x6A718` — printf-style strings left in the release
  build, useful for live tracing on a service jig but not directly part of the
  update-accept logic.
- OSD flow strings (bank 11, English) confirm the exact user-visible flow and the
  no-downgrade wording: `Software Update` (0xB65B2), `Update now` (0xB65C2), `Do you
  want to update via USB?` (0xB65CD), `Checking for updates` (0xB65EE), `Update from
  version … to version …` (0xB6604/0xB661A), `No valid update files found.`
  (0xB6628), `The software version of the device is` / `later than the software
  version of the` / `update file.` (0xB66E2/0xB6708/0xB672F), `Check the software
  version of the update` (0xB673C), `Could not find the update file.` (0xB676D),
  `completing update.` (0xB66B4).
- The image-level **`DUALFW`** magic (see §4) is the only container/header signature
  found anywhere in the 1 MiB image — no separate literal byte string such as
  `.BIN`, `M-J7934`, or a distinct "update file" magic was found being compared
  against in bank 6.
- The version banner `m-J7934CGAA-1007.4` is embedded at file `0xD4FCE` (bank 13)
  inside a small metadata block:

  ```
  0xD4FB0  "          " 00 "SDC  "
  0xD4FC0  "  34         " 00
  0xD4FCE  "m-J7934CGAA-1007.4" 00
  0xD4FE1  "TABLEID002" 00 00 00 00 02
  0xD4FF0  00 04 00 06 00 08 00 0A 00 0C 00 0E 00 10 00 12
  0xD5000  00 14 00 16 00 18 00 1B 00 1D 00 1F 00 21 00 23
  ```
  (a null-terminated model/version banner followed by a small ascending 16-bit
  index/offset table whose consumer was not identified).

### What was *not* established (important caveat)

Direct `MOV DPTR,#<addr>` immediate loads of every one of the bank-11 message
strings above were searched for across the **entire** 1 MiB image and **none were
found** — exactly the same cross-bank indirection problem as §1. This means:

- The exact **file-selection logic** (does it match a filename prefix like `m-J`,
  only check an internal header magic, or just take the first `.Bin`-like file on
  the volume?) was **not located**.
- The exact **checksum verification** code (the additive 16-bit sum that the
  filename tag `[1CB6]` encodes, per `tools/fwtool.py`) was **not located** as a
  disassembled compare/loop in this pass — its existence is corroborated only
  externally by `tools/fwtool.py` reproducing the same sum, not by a traced
  accumulate-and-compare loop in code.
- The exact **version-parse/compare** code (turning the ASCII `1007.4` banner into
  a numeric compare for the anti-downgrade check) was likewise **not located**.

These three items are the most promising next steps for continuing this analysis
(most likely inside bank 6, near the FAT directory-walk code, or in whichever bank
contains the `Update from version…` string's caller) but this session did not
recover them; treat the corresponding bullet points in `docs/update-protocol.md` and
`docs/security.md` ("checksum + model/version gate") as **string/behavioral
evidence**, not yet a code-level trace.

---

## 4. Secure boot / signature check on the boot & update-accept path — high confidence (negative result)

### Per-bank header (identical at the same offset in every one of the 16 banks)

```
+0x000  02 01 06                  LJMP 0x0106            (reset vector)
+0x003  02 25 0D                  LJMP 0x250D
+0x006  12 B6 04                  LCALL 0xB604            (8051 LCALL = 12 <hi> <lo>)
+0x00B  02 00 26                  LJMP 0x0026            (Timer-0 vector)
+0x013  02 2D 2A                  LJMP 0x2D2A
+0x016  55 55 AA AA               magic pattern
+0x01A  41 43 4B 07 FE F8         "ACK" + 3 param bytes
+0x023  02 38 9A                  LJMP 0x389A            (serial/UART interrupt vector, see §5)
+0x100  44 55 41 4C 46 57         "DUALFW" magic
```

Correction (cross-validated against the raw image): only bytes `0x00`–`0x05`
(`02 01 06 02 25 0d` = reset `LJMP 0x0106` + `LJMP 0x250D`) are byte-identical across
all 16 banks. `+0x006` is **bank-specific** — in bank 0 it is `LCALL 0xB604`, but
other banks hold different bytes there (e.g. bank 1 `D2 1A 02 04 7E`). The shared
vectors/markers at `+0x00B`, `+0x013`, `+0x016`, `+0x01A`, `+0x023` and `+0x100`
recur at the same offset in every bank, but the bytes between them vary per bank.

### Reset handler at file `0x000106` (traced instruction-by-instruction)

```
0x000106  E5 90 54 E0 F5 90        mov a,P1; anl a,#0xE0; mov P1,a          ; mask upper 3 bits of Port 1
0x00010C  90 F0 4D 74 22 F0        mov dptr,#0xF04D; mov a,#0x22; movx @dptr,a  ; peripheral init write

; --- 6-byte "DUALFW" self-consistency check ---
0x000112  E4 F8                    clr a; mov r0,a                          ; r0 = 0
0x000114  90 EF F0 E8 93 F9        mov dptr,#0xEFF0; mov a,r0; movc a,@a+dptr; mov r1,a   ; r1 = CODE[0xEFF0+r0]
0x00011A  90 01 00 E8 93 69        mov dptr,#0x0100; mov a,r0; movc a,@a+dptr; xrl a,r1   ; a = CODE[0x0100+r0] ^ r1
0x000120  70 1D                    jnz 0x013F                               ; mismatch -> skip descriptor handling
0x000122  08 B8 06 EE              inc r0; cjne r0,#6,0x0114                ; loop 6 times (len of "DUALFW")

; --- if all 6 bytes of CODE[0x100..0x105] == CODE[0xEFF0..0xEFF5] ("DUALFW"), read one more byte ---
0x000126  90 EF F0 E8 93 F9        mov dptr,#0xEFF0; mov a,r0(=6); movc a,@a+dptr; mov r1,a  ; r1 = CODE[0xEFF6]
0x00012C  94 08 60 0D              subb a,#8; jz 0x013D                     ; ==0x08 -> setb P1.2 (slot/strap A)
0x000130  E9 94 10 60 04           mov a,r1; subb a,#0x10; jz 0x0139        ; ==0x10 -> setb P1.3 (slot/strap B)
0x000135  D2 94 80 06              setb 0x90.4                             ; else -> setb P1.4 (default)
0x000137  80 06 / 0x139 D2 93 80 02 / 0x13D D2 92
0x00013F  78 FF E4  [F6 D8 FD]     mov r0,#0xFF; clr a; loop: mov @r0,a; djnz r0,loop     ; zero internal RAM 0x01-0xFF
0x000145  90 A0 00 7F 00 7E 10 E4  mov dptr,#0xA000; r7=0; r6=0x10; clr a
0x00014D  F0 A3 DF FC DE FA        [movx @dptr,a; inc dptr] * inner(256) * outer(0x10)     ; zero-fill XDATA 0xA000-0xAFFF (4 KiB)
0x000153  90 F8 00 7F 00 7E 08 E4  mov dptr,#0xF800; r7=0; r6=8; clr a
0x00015B  F0 A3 DF FC DE FA        [movx @dptr,a; inc dptr] * inner(256) * outer(8)        ; zero-fill XDATA 0xF800-0xFFFF (2 KiB)
0x000161  75 81 5A                 mov SP,#0x5A
0x000164  02 38 55                 ljmp 0x3855                              ; continue boot
```

Immediately following in ROM (`0x000167`–`~0x1B9`) there is a repeated 19-byte
block, each reading Port 1, masking/rotating its low nibble into a small index, and
ending in `LJMP 0x3900` / `0x3908` / `0x3910` / `0x3918` / … (each target 8 bytes
apart). This looks like a GPIO-hardware-strap-keyed dispatch to several
model/panel-variant continuation routines. **This part is flagged, not asserted:**
this session did not conclusively establish whether these blocks are alternate
fall-through continuations of the same reset path or separate trampolines reached
by computed call from elsewhere; either way they are hardware-variant selection,
not a security mechanism.

### Interpretation

- In *this* dumped image, XDATA `0xEFF0` reads as unprogrammed flash (`FF FF FF …`),
  so the 6-byte compare fails on the very first byte and the "descriptor present"
  branch is never taken in this specific file — consistent with `docs/security.md`'s
  note that the `0xEFF0` slot descriptor is written by the updater only when an
  alternate firmware slot actually exists.
- The **only** integrity-style check anywhere in the reset path is this **plaintext
  6-byte magic-value compare** ("DUALFW" against itself) plus a **1-byte strap
  selector** read from the same table (`0xEFF6` vs. `0x08`/`0x10`). This is not a
  checksum, not a CRC, and categorically not a cryptographic digest or signature —
  it is a fixed magic string compared byte-for-byte, trivially reproducible.
- No hash function, no public-key operation, and no comparison against any secret
  or key material was observed anywhere in this boot path. This directly confirms
  (and gives instruction-level backing to) the "no secure boot / no signature
  verification" conclusion already stated in `docs/security.md`.

---

## 5. UART / serial-port interrupt (ISP path) — bank-independent, high confidence for the ISR itself; protocol above it not recovered

Vector: bank header `+0x023` = `LJMP 0x389A` (identical in every bank; the target
address `0x389A` is below `0x8000` so it is reachable regardless of which of the 16
banks is currently switched in — this is the standard 8051 pattern for keeping
interrupt handlers common across a banked memory map).

Full disassembly of the ISR (file `0x38 9A`–`0x38F7`, ends in `RETI`):

```
0x00389A  C0 E0 C0 83 C0 82 C0 D0   push ACC; push DPH; push DPL; push PSW
0x0038A2  75 D0 08                  mov PSW,#0x08                 ; select register bank 1

; ---- RX path: SCON.RI (bit 0x98.0) ----
0x0038A5  30 98 1B                  jnb 0x98.0,0x38C3             ; RI clear -> skip RX handling
0x0038A8  C2 98                     clr 0x98.0                    ; clear RI
0x0038AA  AF 99                     mov r7,SBUF                   ; r7 = received byte
0x0038AC  78 34                     mov r0,#0x34                  ; r0 -> internal RAM 0x34 (RX write-index)
0x0038AE  E6 24 FC F5 82            mov a,@r0; add a,#0xFC; mov DPL,a
0x0038B3  E4 34 A6 F5 83            clr a; addc a,#0xA6; mov DPH,a  ; DPTR = 0xA600 + RAM[0x34]
0x0038B8  EF F0                     mov a,r7; movx @dptr,a         ; store received byte into RX ring buffer
0x0038BA  06 E6 D3 94 37 40 02      inc @r0; mov a,@r0; setb c; subb a,#0x37; jc 0x38C3
0x0038C1  76 00                     mov @r0,#0                    ; wrap RX index to 0 at 0x37 (55)

; ---- TX path: SCON.TI (bit 0x98.1) ----
0x0038C3  30 99 29                  jnb 0x98.1,0x38EF              ; TI clear -> skip TX handling
0x0038C6  C2 99                     clr 0x98.1                     ; clear TI
0x0038C8  78 37 E6 FF               mov r0,#0x37; mov a,@r0; mov r7,a   ; r7 = RAM[0x37] (TX tail)
0x0038CC  18 66 60 19               dec r0; xrl a,@r0; jz 0x38E9   ; compare vs RAM[0x36] (TX head); equal -> buffer empty
0x0038D0  74 34 2F F5 82            mov a,#0x34; add a,r7; mov DPL,a
0x0038D5  E4 34 A7 F5 83            clr a; addc a,#0xA7; mov DPH,a  ; DPTR = 0xA734 + r7
0x0038DA  E0 F5 99                  movx a,@dptr; mov SBUF,a        ; load next TX byte, write to SBUF
0x0038DD  08 06 E6 D3 94 0F 40 0A   inc r0(->0x37); inc @r0; mov a,@r0; setb c; subb a,#0x0F; jc 0x38EF
0x0038E5  76 00 80 06               mov @r0,#0                      ; wrap TX index to 0 at 0x0F (15)
0x0038E9  90 A6 FB 74 01 F0         mov dptr,#0xA6FB; mov a,#1; movx @dptr,a  ; buffer empty -> set "TX idle" flag

0x0038EF  D0 D0 D0 82 D0 83 D0 E0 32   pop PSW; pop DPL; pop DPH; pop ACC; reti
```

**Findings:**

- This is a classic interrupt-driven UART front end with two small XDATA ring
  buffers inside the 4 KiB block that the reset code zeroes at boot (§4): a
  **55-byte RX ring buffer at `0xA600`–`0xA636`** (index in internal RAM `0x34`) and
  a **15-byte TX ring buffer at `0xA734`–`0xA742`** (head/tail in internal RAM
  `0x36`/`0x37`), plus a TX-idle flag byte at `0xA6FB`.
- The ISR itself contains **no command parsing, no opcode dispatch, and no flash
  write capability** — it is a pure byte relay between `SBUF` and these two RAM
  buffers.
- The 3-byte **`ACK`** tag mentioned in the task brief (bank offset `+0x1A`, i.e.
  file `0x0000001A`, `0x0001001A`, … one per bank — see §4's header table) is part
  of the **static per-bank header block**, not bytes exchanged live over the wire.
  It is a firmware-image marker sitting next to the `55 55 AA AA` pattern, not
  evidence of a live ACK/NAK handshake.
- **Not recovered:** the higher-level command protocol (framing, opcodes, ACK/NAK
  semantics, and any flash-write command) that would consume the RX ring buffer at
  `0xA600` and produce responses into the TX ring buffer at `0xA734`. That consumer
  routine was not located in this pass — most likely it is reached the same
  indirect way as the OSD tables in §1/§3. No baud-rate constant or timer-reload
  value for this UART was identified either (Timer 1's init code, which would set
  the baud rate if this is a timer-generated baud UART, was not analysed here).

**Net assessment for this goal:** a genuine, bank-independent, interrupt-driven UART
byte-relay front end exists and is consistent with a factory/service serial
console or ISP entry point (reachable via a board-level UART header rather than the
display cable), but this session's analysis stopped at the byte-relay layer. Do not
treat this as proof of a specific baud rate, opcode set, or flash-write-over-UART
capability — those remain unconfirmed and are the natural next step.

---

## Summary of confidence levels

| Goal | Finding | Confidence |
|---|---|---|
| 1. Service menu access | "Service Function" = hidden 5th entry appended to the 4-language OSD string table (bank 11, table at `0xB4C50`) | Structural evidence only; exact key sequence **not found** |
| 2. SPI flash driver | RDID `0x9F`@`0x68F34`, WREN `0x06`@`0x68D06`, Sector-Erase `0x20`@`0x6A6C6`, no block/chip erase found, erase counter candidate at XDATA `0x759` | High — traced instruction by instruction |
| 3. USB update file-select / checksum / version compare | OSD flow strings and FAT/USB debug strings confirmed; **file-selection, checksum-loop, and version-compare code not located** | Behavioral/string evidence only for the mechanism; code-level trace incomplete |
| 4. Secure boot / signature | Reset path performs a plaintext 6-byte `DUALFW` magic compare + 1-byte strap selector; **no hash, no public-key op, no secret compare found anywhere** | High confidence in the **negative** result (no crypto) |
| 5. UART ISP | Serial ISR at `0x389A` fully traced: RX/TX ring buffers, byte relay only; **higher-level command protocol not recovered** | High for the ISR mechanics; low for "protocol"/baud/opcodes |
