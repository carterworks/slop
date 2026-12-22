# Driver payload: ICC color profile & Authenticode catalog

The `C34J79xWT.exe` "download" is a WinZip self-extractor holding a Windows monitor
driver package (see `docs/exe-analysis.md`). Two of its files are included here under
`driver/`:

- `driver/C34J79xWT.icm` — the display's ICC color profile.
- `driver/c34j79xwt.cat` — the Authenticode security catalog that signs the package.

Both are **Windows-side** artifacts. Neither has anything to do with the monitor
firmware: the catalog secures the *driver install*, not the flash image, and the ICC
profile is a host color-management file, not firmware. The firmware itself has no
signature at all (`docs/security.md`).

The third package file, `C34J79xWT.inf`, is the driver that installs these two (it
maps the ICM to device IDs `SAM0F1C/1D/1E` = HDMI/DP/Thunderbolt); its contents are
quoted in `docs/exe-analysis.md`, and it is the catalog's second signed member (below).

---

## `C34J79xWT.icm` — ICC color profile

536-byte ICC v2.2 display profile. Decoded header:

| Field | Value |
|---|---|
| Profile/device class | `mntr` (display) |
| Data color space → PCS | `RGB ` → `XYZ ` |
| ICC version | 2.2.0 |
| Created | 2018-03-19 14:03:21 |
| Primary platform | `MSFT` (Windows) |
| Device manufacturer / creator | `SEC` (Samsung Electronics Co.) |
| Rendering intent | 0 (Perceptual) |
| PCS illuminant | X=0.9642 Y=1.0000 Z=0.8249 (D50, per spec) |
| SHA-256 | `09596a24eaea2ab127de8305fd24a480cc8a6c50abc285426947ad73084338fd` |

Tags (9): `desc rXYZ gXYZ bXYZ wtpt rTRC gTRC bTRC cprt`.

- **Description (`desc`):** `Samsung C34J79x`
- **Copyright (`cprt`):** `Copyright(c) 2013 Samsung Electronics Co., Ltd`
- **Media white point (`wtpt`):** X=0.9638 Y=1.0000 Z=0.8217 (D50-adapted)
- **Colorant primaries (chromatically adapted XYZ):**
  - red `rXYZ` = (0.5514, 0.2538, 0.0057)
  - green `gXYZ` = (0.2740, 0.6923, 0.0795)
  - blue `bXYZ` = (0.1384, 0.0539, 0.7366)
- **Tone response (`rTRC`/`gTRC`/`bTRC`):** single-value `curv` gamma **≈ 2.199**
  (i.e. gamma 2.2) on all three channels.

This is a minimal matrix/TRC profile: three colorant XYZ matrices + a 2.2 gamma per
channel + D50-adapted white. Windows loads it as the default color profile for the
monitor when the driver is installed. It carries no gamut/LUT tables (no `A2B*`/`vcgt`),
so it does not touch the video card LUT — it only advertises the panel's primaries and
gamma to color-managed applications.

Reproduce: `python3` decode used the standard ICC layout (128-byte header + tag table).

---

## `c34j79xwt.cat` — Authenticode security catalog (WHQL)

8.7 KB DER PKCS#7 catalog. It is the standard Windows mechanism that lets the OS trust
the unsigned INF/ICM at install time by matching their hashes to a signed catalog.

- SHA-256 of the catalog: `462716f05b6b6415d94a8e590975e17ecad9f0d8f6a3455b84fca2be2b307e6d`

### Signer — this is a **WHQL-certified, Microsoft-signed** package

The package went through Windows Hardware Quality Labs and is signed by **Microsoft**
(not self-signed by Samsung). Certificate chain in the catalog:

```
signer : CN = Microsoft Windows Hardware Compatibility Publisher   (O=Microsoft Corporation)
   ↳ issuer : Microsoft Windows Hardware Compatibility PCA
       ↳ issuer : Microsoft Root Certificate Authority
countersignature (RFC-3161 timestamp):
         CN = Microsoft Time-Stamp Service  ←  Microsoft Time-Stamp PCA  ←  Microsoft Root CA
```

- Signature algorithm: `sha1WithRSAEncryption`; catalog member digests: **SHA-1**
  (typical for a 2018-era WHQL catalog).
- Signing time: **2018-03-21 01:06:46 UTC**; timestamp countersignature 2018-03-21 01:09:47 UTC.

### Signed members (verified against the shipped files)

The catalog attests two files via `File`/`OSAttr` name-value attributes (subject GUID
`{DE351A42-8E59-11D0-8C47-00C04FC295EE}`, the flat-file SIP):

| Catalog member | SHA-1 in catalog | SHA-1 of shipped file | Match |
|---|---|---|---|
| `c34j79xwt.icm` | `0119C819408F78581E8B6C9930166679608772E8` | `0119c819408f78581e8b6c9930166679608772e8` | ✅ |
| `c34j79xwt.inf` | `A3A2326C9902DE699F444DEBE8B7D5B58EA39C21` | `a3a2326c9902de699f444debe8b7d5b58ea39c21` | ✅ |

Both hashes match exactly, confirming the ICM and INF are the genuine, untampered,
Microsoft-attested files. (The catalog does not sign itself, and it does **not**
reference the firmware `.Bin`.)

Reproduce:
```
openssl pkcs7 -inform DER -in driver/c34j79xwt.cat -print_certs -noout
openssl asn1parse -inform DER -in driver/c34j79xwt.cat        # times, OIDs, hashes
shasum -a 1 driver/C34J79xWT.icm                              # == catalog member hash
```

---

## Security takeaway

The **only** cryptographic signing anywhere in this product's distribution is this
Windows driver catalog — a Microsoft WHQL Authenticode signature over the INF + ICM.
It protects the Windows install, not the display. The monitor's own firmware update
path has no signature and no secure boot (`docs/security.md`); do not mistake the
presence of a signed `.cat` for firmware authenticity.
