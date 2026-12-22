import hashlib
from pathlib import Path

import pytest

from eightbitdo_80nd.jieli import crc16_ccitt, enc_cipher, repack_adapter, unpack_adapter

ROOT = Path(__file__).parents[1]
FIRMWARE = ROOT / "firmware/80nd-adapter/1.03/04e498a9-f9e7-4ad5-b9bd-4fcafe091b3c.dat"


def test_crc16_ccitt_known_vector() -> None:
    assert crc16_ccitt(b"123456789") == 0x31C3


def test_enc_cipher_round_trip() -> None:
    data = bytearray(range(64))
    original = bytes(data)

    enc_cipher(data, 0, len(data), 0x2F1B)
    assert bytes(data) != original
    enc_cipher(data, 0, len(data), 0x2F1B)

    assert bytes(data) == original


def test_unpack_adapter_firmware(tmp_path: Path) -> None:
    manifest = unpack_adapter(FIRMWARE, tmp_path / "unpacked")

    assert manifest["fs_version"] == 2
    assert manifest["chipkey"] == 0x2F1B
    assert manifest["entry_point"] == 0x1E000C0
    app = (tmp_path / "unpacked/files/app.bin").read_bytes()
    assert len(app) == 208804
    assert hashlib.sha256(app).hexdigest() == (
        "217088cda39042866b468a2cec8d44d3e04e82aa073f0f0f142b40cd64face81"
    )
    expected_hashes = {
        "decrypted.bin": "36e2d739d3d6cd0dfce4cc7eb34da366dda828fd996c4eb04de39de19e807f3e",
        "top/uboot.boot": "0fdc86aa7807f05af77b3504cd2722c01b563fd4189a2c0d6570965b43ea8b39",
        "top/isd_config.ini": "c7d0aab4c31c507043e481f1d4aec5e0ace0d80b07737bb7ad83c632fe67b441",
        "files/cfg_tool.bin": "89bae2db0dfb98e9100b688b1b7530869cdada792aed35df798a39e3f9b53832",
        "files/tone": "22568697c54554722b4c9d5d2a9744d2351d55aa6a43a31ea44f5d06d8b7e52e",
    }
    for name, expected in expected_hashes.items():
        assert hashlib.sha256((tmp_path / "unpacked" / name).read_bytes()).hexdigest() == expected


def test_repack_original_application_is_byte_identical(tmp_path: Path) -> None:
    application = ROOT / "firmware/80nd-adapter/1.03/unpacked/files/app.bin"
    output = tmp_path / "repacked.dat"

    repack_adapter(FIRMWARE, application, output)

    assert output.read_bytes() == FIRMWARE.read_bytes()


def test_repack_modified_application_round_trips(tmp_path: Path) -> None:
    application = bytearray(
        (ROOT / "firmware/80nd-adapter/1.03/unpacked/files/app.bin").read_bytes()
    )
    application[0x100] ^= 1
    modified = tmp_path / "app.bin"
    modified.write_bytes(application)
    output = tmp_path / "modified.dat"

    repack_adapter(FIRMWARE, modified, output)
    unpack_adapter(output, tmp_path / "reopened")

    assert output.stat().st_size == FIRMWARE.stat().st_size
    assert (tmp_path / "reopened/files/app.bin").read_bytes() == application


def test_repack_refuses_to_overwrite_source() -> None:
    application = ROOT / "firmware/80nd-adapter/1.03/unpacked/files/app.bin"

    with pytest.raises(ValueError, match="refusing to overwrite"):
        repack_adapter(FIRMWARE, application, FIRMWARE)
