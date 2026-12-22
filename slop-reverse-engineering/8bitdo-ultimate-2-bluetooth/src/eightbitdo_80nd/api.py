from __future__ import annotations

import hashlib
import json
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

API_BASE_URL = "https://support.8bitdo.com/restapi/link/v1/"
CATALOG_URL = API_BASE_URL + "client/firmware/select"
PRODUCTS_URL = API_BASE_URL + "client/productlist"
USER_AGENT = "eightbitdo-80nd/0.1"


@dataclass(frozen=True)
class FirmwareRelease:
    device_type: int
    key: str
    name: str
    version: str
    date: str
    size: int
    url: str
    md5: str
    beta: int
    release_notes: str

    @property
    def display_version(self) -> str:
        return self.version

    @classmethod
    def from_json(cls, value: dict[str, Any]) -> FirmwareRelease:
        return cls(
            device_type=int(value["firmware_type"]),
            key=str(value["firmware_key"]),
            name=str(value["fileName"]),
            version=str(value["file_version"]),
            date=str(value["created_at"]),
            size=int(value["fileSize"]),
            url=str(value["fileURL"]),
            md5=str(value["md5"]).lower(),
            beta=int(value.get("beta", 0)),
            release_notes=str(value.get("readme_en", "")),
        )


def fetch_releases(device_type: int = 97, include_beta: bool = False) -> list[FirmwareRelease]:
    body = json.dumps({"firmware_type": device_type, "beta": 1 if include_beta else 0}).encode()
    request = urllib.request.Request(
        CATALOG_URL,
        data=body,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json;charset=UTF-8",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = json.load(response)

    if payload.get("code") != 200:
        raise RuntimeError(f"firmware catalog request failed: {payload!r}")
    return [FirmwareRelease.from_json(item) for item in payload["data"]]


def fetch_products() -> list[dict[str, Any]]:
    body = json.dumps({"product_name": "", "current": 1, "pageSize": 9999, "softtype": 7}).encode()
    request = urllib.request.Request(
        PRODUCTS_URL,
        data=body,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json;charset=UTF-8",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = json.load(response)

    if payload.get("code") != 200:
        raise RuntimeError(f"product catalog request failed: {payload!r}")
    return list(payload["data"]["data"])


def download_release(release: FirmwareRelease, output: Path) -> tuple[str, str]:
    parsed = urlparse(release.url)
    if parsed.scheme != "https" or parsed.hostname != "support.8bitdo.com":
        raise ValueError(f"catalog returned an unexpected firmware URL: {release.url}")
    size_md5 = hashlib.md5(str(release.size).encode(), usedforsecurity=False).hexdigest()
    if size_md5 != release.md5:
        raise ValueError(
            f"catalog size digest mismatch: expected MD5({release.size!r})={size_md5}, "
            f"received {release.md5}"
        )

    md5 = hashlib.md5(usedforsecurity=False)
    sha256 = hashlib.sha256()
    size = 0
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".part")
    try:
        request = urllib.request.Request(release.url, headers={"User-Agent": USER_AGENT})
        with (
            urllib.request.urlopen(request, timeout=60) as response,
            temporary.open("wb") as target,
        ):
            final_url = urlparse(response.geturl())
            if final_url.scheme != "https" or final_url.hostname != "support.8bitdo.com":
                raise ValueError(
                    f"firmware download redirected to unexpected URL: {response.geturl()}"
                )
            while chunk := response.read(1024 * 1024):
                target.write(chunk)
                md5.update(chunk)
                sha256.update(chunk)
                size += len(chunk)

        if size != release.size:
            raise ValueError(f"firmware size mismatch: expected {release.size}, received {size}")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)

    return md5.hexdigest(), sha256.hexdigest()
