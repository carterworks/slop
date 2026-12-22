from dataclasses import dataclass
from uuid import UUID


CS_INTERFACE = 0x24
VC_EXTENSION_UNIT = 0x06


@dataclass(frozen=True)
class Descriptor:
    descriptor_type: int
    subtype: int | None
    raw: bytes


@dataclass(frozen=True)
class ExtensionUnit:
    unit_id: int
    guid: UUID
    controls: bytes


def split_descriptors(data: bytes) -> list[Descriptor]:
    descriptors = []
    offset = 0
    while offset < len(data):
        length = data[offset]
        if length < 2 or offset + length > len(data):
            raise ValueError(f"invalid descriptor length {length} at offset {offset}")
        raw = data[offset : offset + length]
        descriptors.append(
            Descriptor(
                descriptor_type=raw[1],
                subtype=raw[2] if len(raw) > 2 else None,
                raw=raw,
            )
        )
        offset += length
    return descriptors


def extension_units(data: bytes) -> list[ExtensionUnit]:
    units = []
    for descriptor in split_descriptors(data):
        raw = descriptor.raw
        if descriptor.descriptor_type != CS_INTERFACE or descriptor.subtype != VC_EXTENSION_UNIT:
            continue
        if len(raw) < 24:
            raise ValueError("truncated UVC extension unit descriptor")
        pin_count = raw[21]
        control_size_offset = 22 + pin_count
        if control_size_offset >= len(raw):
            raise ValueError("truncated UVC extension unit source list")
        control_size = raw[control_size_offset]
        controls_start = control_size_offset + 1
        controls_end = controls_start + control_size
        if controls_end > len(raw):
            raise ValueError("truncated UVC extension unit control bitmap")
        units.append(
            ExtensionUnit(
                unit_id=raw[3],
                guid=UUID(bytes=raw[4:20]),
                controls=raw[controls_start:controls_end],
            )
        )
    return units
