# Updater Inventory

## Official Downloads

Logitech's C615 download catalog exposes Camera Settings rather than a
standalone C615 firmware image. The Windows 2.5.17 release notes say that it
"incorporates access and ease to firmware updates." The older Logitech Webcam
Software 2.80 is retained because it is the last release-era C615 software and
contains the legacy Logitech update clients.

| Artifact | Size | SHA-256 | Source |
| --- | ---: | --- | --- |
| `LogiCameraSettings_2.5.17.exe` | 103,441,984 | `a9b64fab09541eda147b6b04dfa44da3d91128ea0f53488cba5c87f045040a73` | [Logitech](https://download01.logi.com/web/ftp/pub/techsupport/cameras/Webcams/LogiCameraSettings_2.5.17.exe) |
| `LogiCameraSettings_3.0.23.pkg` | 38,175,196 | `ff8ce22aab2ef7a4e63044585e34497cffd8edb0cc077902ca0da3dbb40f5ea2` | [Logitech](https://download01.logi.com/web/ftp/pub/techsupport/cameras/Webcams/LogiCameraSettings_3.0.23.pkg) |
| `lws280.exe` | 74,520,472 | `a9cbba5638bea99f1d760dd979819026b5969bf7a4dd3591e3fa9639fab22142` | [Logitech](https://download01.logi.com/web/ftp/pub/video/lws/lws280.exe) |
| `lws220.dmg` | 75,737,721 | `f3f952837bafe1b911ba18f8de82f5e174b3b91d14b0c4a516f815565f5ba158` | [Logitech](https://download01.logi.com/web/ftp/pub/video/quickcam/lws220.dmg) |
| `Logitech Webcam Software v2.2 [Multilanguage] (CD).7z` | 259,153,230 | `cf19f8eb9c2f9a7966c621c9aaa8e0c3a7623f4969291ff5056e52c718c40088` | [Internet Archive](https://archive.org/details/logitech-webcam-software-v2.2-cd) |

All five files are stored in the ignored `vendor/` directory. Download them
with `wcurl` from that directory. They must not be committed.

The Internet Archive item is a user-preserved 2011 retail disc, not a download
authenticated by Logitech. Its archive SHA-1,
`f4643222f98f0f6d7680605e7082b65740238a31`, matches the item metadata.

## Signatures

- The macOS package is notarized and signed by `Developer ID Installer:
  Logitech Inc. (QED4VVPZWA)`, timestamped 2020-09-24. `pkgutil` and Gatekeeper
  both accept it.
- The Windows Camera Settings installer and extracted main executable carry an
  Authenticode signature from Logitech Inc., timestamped 2018-06-20. The
  embedded digest matches. Validation with the current Nix trust store cannot
  build the old DigiCert chain, so this is not recorded as a current trust
  decision.
- LWS 2.80 carries an Authenticode signature from Logitech, timestamped
  2012-10-26. Its SHA-1 content digest matches, but its historical VeriSign
  chain is no longer accepted by the current trust store.

## macOS Layout

The package expands into three components:

| Component | Version | Purpose |
| --- | --- | --- |
| Camera Settings | 3.0.23 | Qt user interface and camera control |
| `LogitechWebcamComponent.framework` | 1.0.0 | AVFoundation/IOKit camera and UVC-XU access |
| `LogiVCCoreService.app` | 1.4.15 | Firmware discovery, download, and update engine |

Important extracted binaries:

| Binary | Size | SHA-256 |
| --- | ---: | --- |
| `LogitechCamera` | 2,066,112 | `8985ab7c0d4e27aa65ca26efe72e2db10189b0f6bc580584bbf2eb8db2fcf86b` |
| `LogitechWebcamComponent` | 233,568 | `4533a94d801e27cc28d51db7c04bede6cba7e31c612153897284920ad3a0dc4c` |
| `LogiVCCoreService` | 1,149,424 | `f30251987620077c052549bdc96f95d9fd96b7c93013a8d42dbda1ac315b2b3c` |

The package does not embed a firmware image. Camera Settings embeds a Sparkle
DSA public key for updating the Camera Settings application itself; that key
is not evidence of firmware signing.

## Windows Layout

`LogiCameraSettings_2.5.17.exe` is a 32-bit NSIS package. Its nested
`VideoServiceInstall.exe` expands to a .NET `ServiceLayer.exe`, the native
`LogiDFULib.dll`, camera-control helpers, and a local web administration UI.

| Binary | Size | SHA-256 |
| --- | ---: | --- |
| `ServiceLayer.exe` | 4,477,576 | `cd8797024e5f3d5921e65b7ba3a26f6eda3f24b44c48917ad9f5678df4da95f1` |
| `LogiDFULib.dll` | 804,456 | `1cc427fb194d74fff1b522edd1711a780de3b1cdbc8447badf485664240b196e` |

The .NET service decompiles cleanly with `ilspycmd`. It downloads either a
model-specific interactive updater from `updates.logitech.com`, or a signed
ZIP package for newer conference-camera products. The native library performs
UVC, HID/DFU, EEPROM, MCU, codec, and BLE update operations.

## C615 Applicability

- Camera Settings recognizes USB PID `0x082c`, displays the C615 image, and can
  read its firmware version, CRC, EEPROM version, and sensor information.
- The newer silent-DFU package map contains C930e, BRIO/BRIO S, PTZ Pro/Pro 2,
  GROUP, and MeetUp. It does not contain C615.
- The legacy Logitech update URL form accepts PID and installed firmware data,
  but no tested C615 channel/version mapping resolves to a payload.
- LWS 2.80 and its nested x86/x64 driver packages support `046d:082c`, but
  contain no firmware image. Their `WUApp32.exe` and `WUApp64.exe` are generic
  software-update containers, not C615 firmware flashers.
- Logitech identifies LWS 2.2 as the C615's software at release. The preserved
  2011 Windows disc is installer version `2.20.1116`; its nested x86/x64 driver
  installers are version `2.20.1182.0` and explicitly register PID `0x082c`.
  The disc contains no separately named firmware, ROM, HEX, or model updater.
  Its update UI says it checks for "updated software" and `Setup.ini` requests
  component packages from `http://updates.logitech.com`; this is not evidence
  of a device-firmware release.
- The release-era Mac image is LWS `2.2.13`. Its extracted packages recognize
  PID `0x082c` but contain no firmware image. Its Logitech Updater descriptors
  likewise point to application-package ZIPs on `updates.logitech.com`.

## Historical Search

No public C615 firmware release was found in this bounded search:

- Logitech's archived C615 download page offered LWS 2.51 on
  [2013-01-03](https://web.archive.org/web/20130103041551/http://www.logitech.com/en-us/support/hd-webcam-c615?crid=405&osid=14&bit=64),
  LWS 2.80 on
  [2013-06-07](https://web.archive.org/web/20130607174935/http://www.logitech.com/en-us/support/hd-webcam-c615?crid=405&osid=23&bit=64),
  and LWS 2.51 on
  [2014-09-01](https://web.archive.org/web/20140901175623/http://www.logitech.com/en-us/support/hd-webcam-c615?section=downloads&osid=14&bit=64).
  None of those snapshots lists firmware or a firmware release note.
- Logitech's [LWS 2.x release history](https://support.logi.com/hc/en-us/articles/360023392533-Logitech-Webcam-Software-v2-x-for-Windows-Release-Notes)
  records application, driver, and feature changes through LWS 2.80, but no
  C615 firmware update.
- Wayback CDX lookups for `C615`, `082c`, and `FWUpdate` under Logitech's old
  `download01.logi.com` video and camera paths, `ftp.logitech.com/pub/quickcam`,
  and `updates.logitech.com` produced no C615 firmware URL.
- Public searches for `C615`, `046d:082c`, firmware `7.0.1208`, CRC `0x355e`,
  and common updater filename forms found driver/software pages but no older or
  newer C615 firmware version. GitHub code searches for the version, PID, and
  updater terms also returned no firmware dump or updater. A
  [2024 third-party diagnostic report](https://itgeeknotes.blogspot.com/2024/01/windows-update-logitech-camera-2375.html)
  shows the same `7.0.1208` firmware, `0x355e` CRC, and EEPROM `2.52` as the
  attached camera.
- A December 2022 [Microsoft Update Catalog entry](https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=5da34c2a-7b10-4b3a-b3c2-764ddce2e8b0)
  covers `usb\vid_046d&pid_082c&mi_02`, but Microsoft classifies version
  `2.3.7.5` as a 17 KB camera driver. It is not a C615 device-firmware image.

The best remaining recovery sources are, in order:

1. Old captures, DNS records, or request logs for the legacy
   `updates.logitech.com` service. Reconstructing the exact LWS and Camera
   Settings requests may reveal an unindexed payload URL even when Wayback did
   not crawl the binary.
2. Additional OEM or regional C615 installation discs and preinstalled PC
   recovery images. Compare every disc revision rather than assuming all LWS
   2.2 media are identical.
3. Logitech repair/depot packages, factory tools, engineering SDKs, and vendor
   leaks. A model-specific flasher may never have been exposed through the
   consumer support catalog.
4. A readout from a sacrificial C615 using board-level access or a confirmed
   device-side read command. This should not be attempted on the sole working
   camera until the flash technology, test pads, voltage levels, and recovery
   path are understood.

No standalone C615 firmware download was found in Logitech's current or
archived C615 catalogs, the four official installers, the preserved launch-era
disc, their nested packages, or the bounded vendor-server probes. The working
conclusion is that there is no evidence Logitech publicly released a
replacement. Every observed revision `0x0011` diagnostic is consistent with
firmware `7.0.1208`, but the search does not prove that this was the only
factory firmware. This is an absence finding, not proof that no historical or
internal image exists.
