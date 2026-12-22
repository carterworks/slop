import struct
from pathlib import Path

import pytest

from eightbitdo_80nd.firmware import HEADER_SIZE, crc16_modbus, parse_firmware


def header(length: int, product_id: int = 0x6011) -> bytes:
    return struct.pack("<7I", 0x103, 0x10000, length, product_id, 0, 1, 0)


def test_parse_single_and_multiple_segments(tmp_path: Path) -> None:
    path = tmp_path / "firmware.dat"
    path.write_bytes(header(3) + b"abc" + header(2, 0x6010) + b"de")

    segments = parse_firmware(path)

    assert len(segments) == 2
    assert segments[0].offset == 0
    assert segments[0].header.product_id == 0x6011
    assert segments[0].payload == b"abc"
    assert segments[1].offset == HEADER_SIZE + 3
    assert segments[1].payload == b"de"


def test_parse_rejects_truncated_segment(tmp_path: Path) -> None:
    path = tmp_path / "firmware.dat"
    path.write_bytes(header(10) + b"short")

    with pytest.raises(ValueError, match="past file size"):
        parse_firmware(path)


def test_crc16_modbus_known_vector() -> None:
    assert crc16_modbus(b"123456789") == 0x4B37
