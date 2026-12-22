from __future__ import annotations

import json
import struct
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

from .firmware import parse_firmware

# Format and cipher behavior were independently implemented from the public
# JieLi documentation and kagaimiq/jl-misctools (MIT, copyright Andrey Grigoryev).
HEADER_KEY = 0xFFFF
SFC_BLOCK_SIZE = 32


def crc16_ccitt(data: bytes, initial: int = 0) -> int:
    crc = initial
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def enc_cipher(data: bytearray, offset: int, size: int, key: int = HEADER_KEY) -> None:
    for index in range(size):
        data[offset + index] ^= key & 0xFF
        key = ((key << 1) ^ (0x1021 if key & 0x8000 else 0)) & 0xFFFF


def sfc_cipher(
    data: bytearray,
    offset: int,
    size: int,
    *,
    base: int,
    key: int,
) -> None:
    for index in range(0, size, SFC_BLOCK_SIZE):
        line_size = min(size - index, SFC_BLOCK_SIZE)
        line_key = key ^ ((offset + index - base) >> 2)
        enc_cipher(data, offset + index, line_size, line_key)


def decode_chipkey(data: bytes) -> int:
    if len(data) != 32:
        raise ValueError(f"expected a 32-byte chipkey record, got {len(data)}")
    threshold = sum(data[:16]) & 0xFF
    if threshold >= 0xE0:
        threshold = 0xAA
    elif threshold <= 0x10:
        threshold = 0x55
    key = 0
    for index in range(16):
        if data[16 + index] ^ data[15 - index] < threshold:
            key |= 1 << index
    return key


@dataclass(frozen=True)
class JlfsEntry:
    header_offset: int
    data_crc: int
    offset: int
    size: int
    flags: int
    reserved: int
    index: int
    name: str
    data_offset: int
    data_size: int


def _entry(
    data: bytearray,
    offset: int,
    *,
    database: int,
    data_after_header: bool = False,
) -> JlfsEntry:
    if offset + 32 > len(data):
        raise ValueError(f"truncated JLFS entry at 0x{offset:x}")
    header_crc, header = struct.unpack_from("<H30s", data, offset)
    actual_crc = crc16_ccitt(header)
    if header_crc != actual_crc:
        raise ValueError(
            f"JLFS entry CRC mismatch at 0x{offset:x}: "
            f"expected 0x{header_crc:04x}, computed 0x{actual_crc:04x}"
        )
    data_crc, entry_offset, size, flags, reserved, index, raw_name = struct.unpack(
        "<HIIBBH16s", header
    )
    name = raw_name.split(b"\0", 1)[0].decode("ascii")
    data_offset = offset + 32 if data_after_header else database + entry_offset
    data_size = offset + size - data_offset if data_after_header else size
    return JlfsEntry(
        offset,
        data_crc,
        entry_offset,
        size,
        flags,
        reserved,
        index,
        name,
        data_offset,
        data_size,
    )


def _direct_entries(data: bytearray, base: int, offset: int = 0) -> list[JlfsEntry]:
    entries = []
    while True:
        header_offset = base + offset
        entry = _entry(data, header_offset, database=base)
        entries.append(entry)
        offset += 32
        if entry.index:
            return entries


def _decrypt_bankcb(data: bytearray, base: int) -> None:
    bank_count = 1
    index = 0
    while index < bank_count:
        header_offset = base + index * 16
        enc_cipher(data, header_offset, 16)
        header, expected_crc = struct.unpack_from("<14sH", data, header_offset)
        actual_crc = crc16_ccitt(header)
        if expected_crc != actual_crc:
            raise ValueError(f"BANKCB bank {index} header CRC mismatch")
        bank_id, bank_size, _, bank_offset, _ = struct.unpack("<HHIIH", header)
        if index == 0:
            bank_count = bank_id
        enc_cipher(data, base + bank_offset, bank_size)
        index += 1


def _write_entry(data: bytearray, entry: JlfsEntry, output: Path) -> dict[str, object]:
    if (
        entry.data_offset < 0
        or entry.data_size < 0
        or entry.data_offset + entry.data_size > len(data)
    ):
        raise ValueError(f"JLFS entry {entry.name!r} extends past the firmware payload")
    content = bytes(data[entry.data_offset : entry.data_offset + entry.data_size])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(content)
    crc_valid = entry.data_crc == 0xFFFF or crc16_ccitt(content) == entry.data_crc
    if not crc_valid:
        raise ValueError(f"data CRC mismatch for {entry.name!r}")
    value = asdict(entry)
    value["crc_valid"] = crc_valid
    return value


def unpack_adapter(path: Path, output: Path) -> dict[str, object]:
    segments = parse_firmware(path)
    if len(segments) != 1 or segments[0].header.product_id != 0x6011:
        raise ValueError("expected one 80ND adapter segment for product 0x6011")
    data = bytearray(segments[0].payload)
    if len(data) < 32:
        raise ValueError("truncated JieLi flash image")

    encrypted_header = bytes(data[:32])
    header = bytearray(encrypted_header)
    enc_cipher(header, 0, 32)
    expected_crc = int.from_bytes(header[:2], "little")
    if expected_crc == 0 or crc16_ccitt(header[2:]) != expected_crc:
        raise ValueError("JieLi flash header CRC mismatch")
    header[4:8] = encrypted_header[4:8]
    header[16:32] = encrypted_header[16:32]
    (
        _,
        burner_size,
        raw_vid,
        flash_size,
        fs_version,
        block_alignment,
        reserved,
        special_option,
        raw_pid,
    ) = struct.unpack("<HH4sIBBBB16s", header)
    vid = raw_vid.decode("ascii")
    pid = raw_pid.rstrip(b"\0").decode("ascii")

    output.mkdir(parents=True, exist_ok=True)
    top_output = output / "top"
    top_output.mkdir()
    top_entries = []
    app_base = None
    chipkey = None
    top_offset = 32
    while True:
        enc_cipher(data, top_offset, 32)
        entry = _entry(data, top_offset, database=0)
        top_entries.append(entry)
        if entry.name == "uboot.boot":
            _decrypt_bankcb(data, entry.data_offset)
            _write_entry(data, entry, top_output / entry.name)
        elif entry.name == "isd_config.ini":
            config = bytes(data[entry.data_offset : entry.data_offset + entry.data_size])
            if len(config) < 34:
                raise ValueError("truncated isd_config.ini")
            encoded_key, key_crc = struct.unpack_from("<32sH", config)
            if crc16_ccitt(encoded_key) != key_crc:
                raise ValueError("chipkey record CRC mismatch")
            chipkey = decode_chipkey(encoded_key)
            _write_entry(data, entry, top_output / entry.name)
        elif entry.name == "app_dir_head" and entry.flags == 0x81:
            app_base = entry.data_offset
        elif not entry.flags & 0x10:
            _write_entry(data, entry, top_output / entry.name)
        top_offset += 32
        if entry.index:
            break

    if app_base is None or chipkey is None:
        raise ValueError("JieLi application directory or chipkey is missing")

    decrypted_until = app_base
    app_entries = []
    resource_entries = []
    resource_children: dict[str, list[dict[str, object]]] = {}
    relative_offset = 0
    entry_point = None
    files_output = output / "files"
    files_output.mkdir()
    while True:
        entry_offset = app_base + relative_offset
        decrypt_end = ((entry_offset + 32 + 31) // 32) * 32
        if decrypted_until < decrypt_end:
            sfc_cipher(
                data,
                decrypted_until,
                decrypt_end - decrypted_until,
                base=app_base,
                key=chipkey,
            )
            decrypted_until = decrypt_end
        entry = _entry(data, entry_offset, database=app_base, data_after_header=True)
        next_offset = relative_offset + entry.size
        next_decrypt_end = app_base + next_offset
        if not entry.index:
            next_decrypt_end = ((next_decrypt_end + 32 + 31) // 32) * 32
        if decrypted_until < next_decrypt_end:
            sfc_cipher(
                data,
                decrypted_until,
                next_decrypt_end - decrypted_until,
                base=app_base,
                key=chipkey,
            )
            decrypted_until = next_decrypt_end

        if not app_entries:
            entry_point = entry.offset
            nested = _direct_entries(
                data, entry.header_offset, entry.data_offset - entry.header_offset
            )
            for child in nested:
                app_entries.append(child)
                if child.flags == 0x82:
                    _write_entry(data, child, files_output / child.name)
        else:
            resource_entries.append(entry)
            if entry.flags == 0x82:
                _write_entry(data, entry, files_output / entry.name)
            elif entry.flags == 0x83:
                _write_entry(data, entry, files_output / entry.name)
                children = _direct_entries(
                    data, entry.header_offset, entry.data_offset - entry.header_offset
                )
                resource_children[entry.name] = []
                for child in children:
                    value = _write_entry(
                        data,
                        child,
                        files_output / f"{entry.name}-extracted" / child.name,
                    )
                    resource_children[entry.name].append(value)

        relative_offset = next_offset
        if entry.index:
            break

    (output / "decrypted.bin").write_bytes(data)
    manifest = {
        "format": "jl-new-fw",
        "burner_size": burner_size,
        "vid": vid,
        "flash_size": flash_size,
        "fs_version": fs_version,
        "block_alignment": block_alignment,
        "reserved": reserved,
        "special_option": special_option,
        "pid": pid,
        "chipkey": chipkey,
        "entry_point": entry_point,
        "top_entries": [asdict(entry) for entry in top_entries],
        "app_entries": [asdict(entry) for entry in app_entries],
        "resource_entries": [asdict(entry) for entry in resource_entries],
        "resource_children": resource_children,
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def repack_adapter(original: Path, application: Path, output: Path) -> None:
    if original.resolve() == output.resolve():
        raise ValueError("refusing to overwrite the original firmware image")
    new_application = application.read_bytes()
    original_data = original.read_bytes()
    segments = parse_firmware(original)
    if len(segments) != 1 or segments[0].header.product_id != 0x6011:
        raise ValueError("expected one 80ND adapter segment for product 0x6011")

    with tempfile.TemporaryDirectory() as directory:
        unpacked = Path(directory) / "unpacked"
        manifest = unpack_adapter(original, unpacked)
        decrypted = bytearray((unpacked / "decrypted.bin").read_bytes())
        app_entry = next(entry for entry in manifest["app_entries"] if entry["name"] == "app.bin")
        if len(new_application) != app_entry["data_size"]:
            raise ValueError(
                f"replacement app.bin must be exactly {app_entry['data_size']} bytes, "
                f"got {len(new_application)}"
            )

        app_header = app_entry["header_offset"]
        app_offset = app_entry["data_offset"]
        decrypted[app_offset : app_offset + len(new_application)] = new_application
        struct.pack_into("<H", decrypted, app_header + 2, crc16_ccitt(new_application))
        struct.pack_into(
            "<H",
            decrypted,
            app_header,
            crc16_ccitt(decrypted[app_header + 2 : app_header + 32]),
        )

        app_area_header = app_header - 32
        first_resource = min(entry["header_offset"] for entry in manifest["resource_entries"])
        struct.pack_into(
            "<H",
            decrypted,
            app_area_header + 2,
            crc16_ccitt(decrypted[app_area_header + 32 : first_resource]),
        )
        struct.pack_into(
            "<H",
            decrypted,
            app_area_header,
            crc16_ccitt(decrypted[app_area_header + 2 : app_area_header + 32]),
        )

        encrypted_end = max(
            entry["header_offset"] + entry["size"] for entry in manifest["resource_entries"]
        )
        sfc_cipher(
            decrypted,
            app_area_header,
            encrypted_end - app_area_header,
            base=app_area_header,
            key=manifest["chipkey"],
        )
        packed_payload = bytearray(segments[0].payload)
        packed_payload[app_area_header:encrypted_end] = decrypted[app_area_header:encrypted_end]
        output.parent.mkdir(parents=True, exist_ok=True)
        temporary = output.with_suffix(output.suffix + ".part")
        temporary.write_bytes(original_data[:28] + packed_payload)

        verification = Path(directory) / "verification"
        unpack_adapter(temporary, verification)
        if (verification / "files/app.bin").read_bytes() != new_application:
            temporary.unlink(missing_ok=True)
            raise RuntimeError("repacked firmware failed round-trip verification")
        temporary.replace(output)
