# Hidden, Debug, And Recovery Functionality

## Confirmed Accessible Paths

### Local Firmware File Picker

The web updater has an undisclosed local-update path. On the firmware-selection
screen, hold Control while activating Update. The click handler invokes a hidden
file input instead of downloading the selected release.

Access sequence:

1. Select the 80ND controller or receiver.
2. Connect and reach Select Firmware.
3. Hold Control and click Update.
4. Select a local file ending in `.dat`.

The handler creates a local firmware object with no server URL, key, version,
MD5, release date, or notes. The common parser then reads one or two 28-byte
headers. Before writing, the update flow checks the header component ID against
the connected device. It does not cryptographically authenticate the local
file on the host.

This is the clearest hidden user-accessible update function. It enables offline
updates and host-side downgrade/custom-image attempts. Device-side acceptance
of downgraded or modified protected payloads was not tested.

### Recovery And Boot Modes

The current product API publishes a controller recovery sequence:

1. Power the controller off.
2. Hold L1 + R1 while pressing Home.
3. Wait for the Power LED to blink.
4. Connect USB.

External updater guidance and the replacement utility use holding Pair while
connecting the adapter to enter its bootloader. The official clients can also
send command `0x000c` to transition supported runtime devices automatically.

Generic 8BitDo bootloader PIDs accepted by the web client include `2dc8:05c4`
and `2dc8:3208`. The updater reads the internal component ID after connection;
the generic VID:PID alone is not sufficient to select firmware safely.

### Verbose Browser Diagnostics

The production web updater logs complete command packets, firmware chunks,
responses, CRCs, flash offsets, erase/write outcomes, internal PIDs, and state
transitions to the browser developer console. Opening browser DevTools exposes
these logs without modifying a device, although starting an update naturally
does. This is diagnostic leakage rather than a separate device command surface.

## Build And Server Switches

Windows contains production and test API roots:

```text
https://support.8bitdo.com/restapi/link/v1/client
https://support.8bitdo.cn/restapi/link/v1/client
https://supporttest.8bitdo.com/restapi/link/v1/client
https://supporttest.8bitdo.cn/restapi/link/v1/client
```

The compile-time/static `appbeta` value selects test hosts when nonzero. V1.34
ships with `appbeta = "0"`; no user-facing switch was found. Language selects
the `.com` or `.cn` production root.

The macOS app sets `NSAllowsArbitraryLoads = true`, so App Transport Security
does not prevent plaintext endpoints. Its Sparkle public key protects only app
updates, not controller firmware.

## Firmware-Visible Debug Evidence

The adapter's plaintext boot footer contains `RESET`, `UPDATE_JUMP`, `PSRAM`,
`VLVD`, and GPIO-like `PB01_08_0`. `UPDATE_JUMP` confirms a normal boot-to-update
handoff. None of these strings establishes a shell, factory interface, or
signature bypass.

After adapter decryption, its bootloader exposes a compiled `UARTUPDATE` path,
and its application contains a code-referenced `autotest` string at
`0x01e18f42`. The runtime image also carries multiple Nintendo, Xbox, Sony, and
XUSB personalities. Access conditions for `autotest` and UART update remain
unresolved; neither path was activated on hardware.

No adapter certificate/signature bypass is needed at the file-format layer: its
protection is reversible with embedded chipkey `0x2f1b`, and only CRC/checksum
validation has been identified. This has not been confirmed by flashing a
modified image.

## Unresolved Hardware Debug Access

The controller's `YC3121-L` provides ROM UART plus controlled SWD/JTAG-capable
pins. FCC photographs show unlabeled test-pad banks but do not establish their
routing. No debug-port interaction was attempted. Controller hidden-handler
analysis still requires its secure-flash transform, a debug readout, or a
plaintext firmware build.
