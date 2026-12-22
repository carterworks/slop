# Security Analysis

## Confirmed

### Distribution

- Current official download pages and direct installer URLs use HTTPS.
- The macOS installer is signed, notarized, and accepted by Gatekeeper.
- The Windows installers carry historical Authenticode signatures whose
  embedded content digests match.

### Legacy Updater Download Verification

The Camera Settings service constructs model-specific update URLs with plain
HTTP at `updates.logitech.com`. The server currently redirects known products
to HTTPS CloudFront objects. Because the initial request is HTTP, transport
confidentiality and redirect integrity depend on the payload signature rather
than TLS alone.

The Windows client downloads `file.exe.sig` before `file.exe`. It computes MD5
over the executable and verifies an RSA PKCS#1 v1.5 signature. The ordinary
production and test public keys are 512-bit RSA keys; the newer silent-DFU key
is 2048-bit. MD5 and 512-bit RSA are cryptographically obsolete. The check is
still stronger than an unauthenticated checksum, but it must not be described
as modern secure update verification.

This signature covers the downloaded updater executable. It does not by itself
prove that the C615 bootloader validates firmware images.

### Newer Package Verification

The newer Windows silent-DFU path downloads a ZIP and a `.sig` sidecar, verifies
the package before extraction, then passes extracted component images to
`LogiDFULib.dll`. The native library contains explicit image-signature failure
paths for video and audio images and separate checksum/verification phases.
The exact image signature format and trust anchor are not yet recovered.

These packages target newer conference products; C615 is not in their static
PID map.

## Service Attack Surface

Windows Camera Settings installs a local OWIN service, normally on ports 4800
and 4801. It enables CORS for every origin, header, and method.

- Firmware update, camera, call-control, and crop-assist controllers carry a
  Hawk/HMAC authentication filter backed by cloud-provisioned API keys.
- The bundled administration controller does not carry that filter and exposes
  state-changing BLE, Bluetooth, tone, and motor-delay GET/POST routes.
- WebSocket paths include `/BLEService`, `/FirmwareUpdaterService`, and
  crop-assist services.

The unauthenticated administration routes are a software-suite finding, not a
C615 device vulnerability. The C615 does not expose the BLE/audio-conference
features those routes target.

The service binaries contain long-lived vendor cloud credentials. Their values
are intentionally not copied into tracked files and were not used. Embedding
cloud credentials in a redistributable client is a security design flaw even
if the credentials have since expired or been revoked.

## Not Established

- No C615 firmware image is available yet, so its image checksum and signature
  format are unknown.
- Device-side signature validation has not been demonstrated.
- Secure boot has not been demonstrated. A `secureBoot` branch exists in the
  shared audio/codec updater for newer composite devices; it is not evidence
  for C615 secure boot.
- Anti-rollback behavior is unknown.
- The meaning and access policy of all C615 extension-unit controls are not yet
  fully enumerated.
- No hidden or debug C615 firmware command has been confirmed.

No write, reset, bootloader-entry, erase, or update command has been sent to
the attached camera.
