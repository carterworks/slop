import io
from pathlib import Path

import pytest

from eightbitdo_80nd import api
from eightbitdo_80nd.api import FirmwareRelease, download_release
from eightbitdo_80nd.cli import _release_for_version


class FakeResponse(io.BytesIO):
    def geturl(self) -> str:
        return "https://support.8bitdo.com/bd-uploads/files/test.dat"


class RedirectedResponse(FakeResponse):
    def geturl(self) -> str:
        return "https://example.com/firmware.dat"


def release(version: str = "2.00") -> FirmwareRelease:
    return FirmwareRelease(
        device_type=97,
        key="test",
        name="Ultimate 2",
        version=version,
        date="2025-10-09",
        size=3,
        url="https://support.8bitdo.com/bd-uploads/files/test.dat",
        md5="eccbc87e4b5ce2fe28308fd9f2a7baf3",
        beta=0,
        release_notes="",
    )


def test_release_parsing_and_version_display() -> None:
    parsed = FirmwareRelease.from_json(
        {
            "firmware_type": 97,
            "firmware_key": "1980",
            "fileName": "Ultimate 2",
            "file_version": "1.04",
            "created_at": "2025-06-06",
            "fileSize": 139832,
            "fileURL": "https://support.8bitdo.com/bd-uploads/files/example.dat",
            "md5": "0DE893743C0C48E168C95C81C58E2C5B",
        }
    )

    assert parsed.display_version == "1.04"
    assert parsed.md5 == "0de893743c0c48e168c95c81c58e2c5b"


def test_release_selection() -> None:
    releases = [release("2.00"), release("1.04")]

    assert _release_for_version(releases, None).display_version == "2.00"
    assert _release_for_version(releases, "1.04").display_version == "1.04"
    with pytest.raises(RuntimeError, match="available versions"):
        _release_for_version(releases, "9.99")


def test_download_rejects_untrusted_catalog_host(tmp_path: Path) -> None:
    malicious = FirmwareRelease(**{**release().__dict__, "url": "https://example.com/firmware.dat"})

    with pytest.raises(ValueError, match="unexpected firmware URL"):
        download_release(malicious, tmp_path / "firmware.dat")


def test_download_validates_vendor_size_digest_before_request(tmp_path: Path) -> None:
    invalid = FirmwareRelease(**{**release().__dict__, "md5": "0" * 32})

    with pytest.raises(ValueError, match="size digest mismatch"):
        download_release(invalid, tmp_path / "firmware.dat")


def test_download_streams_and_hashes_content(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        api.urllib.request, "urlopen", lambda request, timeout: FakeResponse(b"abc")
    )
    output = tmp_path / "firmware.dat"

    md5, sha256 = download_release(release(), output)

    assert output.read_bytes() == b"abc"
    assert md5 == "900150983cd24fb0d6963f7d28e17f72"
    assert sha256 == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"


def test_download_rejects_cross_origin_redirect(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        api.urllib.request,
        "urlopen",
        lambda request, timeout: RedirectedResponse(b"abc"),
    )

    with pytest.raises(ValueError, match="redirected to unexpected URL"):
        download_release(release(), tmp_path / "firmware.dat")
