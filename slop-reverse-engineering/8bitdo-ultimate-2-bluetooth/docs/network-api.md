# Firmware Network API

Captured on 2026-08-31 from Ultimate Software Online and cross-checked against
Ultimate Software V2 for macOS and Windows. None of these endpoints require
authentication.

## Current HTTPS API

Base URL:

```text
https://support.8bitdo.com/restapi/link/v1
```

### Product List

```http
POST /client/productlist
Content-Type: application/json;charset=UTF-8

{"product_name":"","current":1,"pageSize":9999,"softtype":7}
```

The 80ND entry is:

```json
{
  "product_name": "Ultimate 2 Bluetooth Controller",
  "product_code": "80ND",
  "firmware_type": 97,
  "soft_isboot": 1
}
```

The exact request and response are embedded in
`firmware/api/web-initial.har`.

### Product Details

```http
POST /client/productquery
Content-Type: application/json;charset=UTF-8

{"product_code":"80ND"}
```

This returns controller connection instructions and the receiver relation:

```json
{
  "product_name": "Ultimate 2 Bluetooth Controller Receiver",
  "product_code": "80ND_ADAPTER",
  "firmware_name": "Ultimate 2 Adapter",
  "firmware_type": 98
}
```

The exact exchange is in `firmware/api/web-80nd-adapter-preconnect.har`.

### Firmware Catalog

```http
POST /client/firmware/select
Content-Type: application/json;charset=UTF-8

{"firmware_type":98,"beta":0}
```

Type `97` selects the controller and type `98` selects the adapter. `beta` is
sent as `0` for the initial list and `1` by the firmware-selection screen.
Responses are captured in `firmware/api/current-select-97.json` and
`firmware/api/current-select-98.json`.

Beta-inclusive responses are in `current-select-97-beta.json` and
`current-select-98-beta.json`. Type 97 additionally returns controller 2.01 beta
3 (`0bb717...dat`, 142392 bytes), which is retained and manifested locally.

The Windows desktop client uses the same endpoint with an empty POST body and
query parameters instead:

```http
POST /client/firmware/select?firmware_type=98&beta=0
Content-Type: application/json
Content-Length: 0
```

Both forms were accepted by the service. The desktop `HttpTool.Post` receives a
dictionary but ignores it, so only the query string controls that request.

The macOS client uses a JSON body like the web client, but its older internal
device enum serializes symbolic strings rather than numeric types:

```json
{"firmware_type":"S_80ND","beta":0}
```

Related values are `S_80NDReceiver` and `S_80NDBoot`. Another supported code
path uses `Ultimate2`, `Ultimate2Receiver`, and `Ultimate2Boot`. Current web and
Windows clients map the 80ND family to numeric 97/98 instead.

Each release contains:

| Field | Meaning |
|---|---|
| `firmware_key` | Server-side release identifier |
| `firmware_type` | Product firmware type, `97` or `98` |
| `file_version` | Display version such as `2.00` |
| `fileSize` | Expected byte length |
| `fileURL` | Direct HTTPS firmware URL |
| `md5` | MD5 of the decimal `fileSize` string, not the file content |
| `beta` | Stable/beta marker |
| `readme`, `readme_en` | Release notes |

The web updater downloads `fileURL` with a direct unauthenticated GET. It checks
only `Blob.size == fileSize`; it never evaluates `md5`.

After downloading, it makes a telemetry call:

```http
POST /client/firmware/download
Content-Type: application/json;charset=UTF-8

{"firmware_key":"1979","platform":2,"soft_type":<client-id>}
```

Platform values are `1` Windows, `2` macOS, and `5` Linux. This call is not
needed to retrieve firmware and was not replayed because it changes server-side
download counters.

The macOS client supplies JSON telemetry fields instead of query parameters:

```json
{"software_type":"10","firmware_key":"<key>","platform":2}
```

It also exposes:

```text
POST /client/firmware/activity
POST /client/firmware/checkversion
```

`activity` receives `software_type`, `activity_type`, and `platform`.
`checkversion` receives `firmware_type`, `file_version`, `beta`, and lowercase
`isloadbeta`. These are availability/telemetry surfaces, not firmware byte
transports.

## Legacy HTTP API

The desktop updater also exposes the older plaintext endpoint:

```http
POST http://dl.8bitdo.com:8080/firmware/select
Type: 98
Beta: 1
```

`Type: 97` returns controller releases and `Type: 98` returns adapter releases.
The response's `filePathName` is fetched relative to
`http://dl.8bitdo.com:8080/`. Exact responses and headers are under
`firmware/api/select-97.*` and `firmware/api/select-98.*`.

Omitting `Type`, or sending `Type: 0`, returned an empty list during this
capture. Older clients relied on omission returning the entire catalog.

HTTPS on port 8080 is not supported; a TLS handshake receives a plaintext
protocol response and fails with `wrong version number`.

## Integrity Cross-Check

The HTTPS and HTTP URLs for each release produce byte-identical files. All three
API `md5` values differ from content MD5 because they hash the decimal byte
length:

| Target | Version | Size | Advertised MD5 | Actual MD5 | SHA-256 |
|---|---:|---:|---|---|---|
| Controller | 1.04 | 139832 | `0de893743c0c48e168c95c81c58e2c5b` | `22b12366ddd1ebb84e8f053a1aa852bf` | `7be7dc42f2deae0adbce2beaafc7473d9ffe279c3f5f31ee92ffc5a0b8381390` |
| Controller | 2.00 | 142392 | `e0e78a6e18c270370955b1aecb3e2b59` | `2e5cd6028a8cd0464aa37e3c54ee8f72` | `bf9f4f56a16ca4adc74a07855781612383e3c77ed62ba3717154829c41ef9193` |
| Controller beta 3 | 2.01 | 142392 | `e0e78a6e18c270370955b1aecb3e2b59` | `98efb299abe9005302f0cef4b7d565e1` | `aba96563c21ad9f3d47506a47cab6f24eda4fe84080599cdbb79d80865ebf99b` |
| Adapter | 1.03 | 262172 | `efcc27aaaae2cc59e5ffd8e5be764dd3` | `cdbfb97a31d6433ca7cc27bf1577d3d4` | `4e48804cacfd2baa436346b31aed3f6063855bcfb232a6cca3429a29939996d1` |

For example, `MD5("142392")` is
`e0e78a6e18c270370955b1aecb3e2b59`. Windows symbol-backed decompilation proves
that `HttpTool.HttpDownload` computes
`Tools.GenerateMD5(fileStream.Length.ToString())`. The check is therefore only a
second encoding of file length and provides no content integrity. The weak HTTP
ETags likewise encode size and apparent modification time, not a digest.

## Downloader

The independent downloader uses the current HTTPS API:

```sh
uv run eightbitdo-80nd products
uv run eightbitdo-80nd catalog
uv run eightbitdo-80nd catalog --type 98
uv run eightbitdo-80nd download --type 98 --version 1.03
```

It constrains downloads to HTTPS on `support.8bitdo.com`, validates the vendor's
size-MD5 convention, enforces the API byte length, and calculates content MD5
and SHA-256 while streaming to a temporary file.
