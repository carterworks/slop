import hashlib
import json
from pathlib import Path

import pytest

from eightbitdo_80nd.firmware import parse_firmware

ROOT = Path(__file__).parents[1]


@pytest.mark.parametrize(
    "manifest_path",
    [ROOT / "firmware/80nd/manifest.json", ROOT / "firmware/80nd-adapter/manifest.json"],
)
def test_firmware_artifacts_match_manifests(manifest_path: Path) -> None:
    manifest = json.loads(manifest_path.read_text())
    for release in manifest["releases"]:
        path = manifest_path.parent / release["path"]
        data = path.read_bytes()

        assert len(data) == release["size"]
        assert hashlib.md5(data, usedforsecurity=False).hexdigest() == release["actual_md5"]
        assert hashlib.sha256(data).hexdigest() == release["actual_sha256"]
        assert (
            hashlib.md5(str(len(data)).encode(), usedforsecurity=False).hexdigest()
            == release["advertised_md5"]
        )


def test_retained_firmware_headers() -> None:
    controller = parse_firmware(ROOT / "firmware/80nd/2.00/9f6028ffdc529bf958fedea0dc133bf2.dat")
    adapter = parse_firmware(
        ROOT / "firmware/80nd-adapter/1.03/04e498a9-f9e7-4ad5-b9bd-4fcafe091b3c.dat"
    )
    beta = parse_firmware(ROOT / "firmware/80nd/2.01-beta3/0bb717ccdfb5dbded3c8e4a24edd6c6b.dat")

    assert [segment.header.product_id for segment in controller] == [0x6010, 0x600F]
    assert [segment.header.length for segment in controller] == [0x2200, 0x20A00]
    assert [segment.header.product_id for segment in adapter] == [0x6011]
    assert [segment.header.length for segment in adapter] == [0x40000]
    assert beta[1].header.version_number == 201
    assert beta[1].header.beta == 3
