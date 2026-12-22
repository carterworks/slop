from __future__ import annotations

import struct
from dataclasses import dataclass
from pathlib import Path

HEADER_SIZE = 28


@dataclass(frozen=True)
class FirmwareHeader:
    version: int
    destination: int
    length: int
    product_id: int
    reserved1: int
    revision: int
    reserved2: int

    @property
    def version_number(self) -> int:
        return self.version & 0xFFFF

    @property
    def beta(self) -> int:
        return self.version >> 16

    @classmethod
    def parse(cls, data: bytes, offset: int = 0) -> FirmwareHeader:
        if len(data) - offset < HEADER_SIZE:
            raise ValueError(f"truncated firmware header at offset 0x{offset:x}")
        return cls(*struct.unpack_from("<7I", data, offset))


@dataclass(frozen=True)
class FirmwareSegment:
    offset: int
    header: FirmwareHeader
    payload: bytes


def parse_firmware(path: Path) -> list[FirmwareSegment]:
    data = path.read_bytes()
    segments: list[FirmwareSegment] = []
    offset = 0
    while offset < len(data):
        header = FirmwareHeader.parse(data, offset)
        payload_offset = offset + HEADER_SIZE
        payload_end = payload_offset + header.length
        if payload_end > len(data):
            raise ValueError(
                f"segment at 0x{offset:x} extends to 0x{payload_end:x}, "
                f"past file size 0x{len(data):x}"
            )
        segments.append(FirmwareSegment(offset, header, data[payload_offset:payload_end]))
        offset = payload_end
    if not segments:
        raise ValueError("empty firmware file")
    return segments


def crc16_modbus(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xA001 if crc & 1 else 0)
    return crc
