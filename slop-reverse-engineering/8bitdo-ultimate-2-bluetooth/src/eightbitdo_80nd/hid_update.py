from __future__ import annotations

import struct
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .firmware import FirmwareSegment, crc16_modbus, parse_firmware

VENDOR_ID = 0x2DC8
ADAPTER_RUNTIME_PRODUCT_ID = 0x310B
ADAPTER_INTERNAL_PRODUCT_ID = 0x6011
ADAPTER_USAGE_PAGE = 0xFF7A
CONTROLLER_PRODUCT_ID = 0x600F
CONTROLLER_SECONDARY_PRODUCT_ID = 0x6010
CONTROLLER_USAGE_PAGE = 0x0001
CONTROLLER_USAGE = 0x0005
BOOTLOADER_PRODUCT_IDS = {0x05C4, 0x3208}

PACKET_SIZE = 63
CHUNK_SIZE = 46
REPORT_ID_APP = 0x81
REPORT_ID_BOOT = 0

CMD_ERASE_FLASH = 4
CMD_READ_DEVICE_ID = 8
CMD_JUMP_TO_BOOT = 12
CMD_RESET = 7
CMD_WRITE_FLASH = 3
CMD_READ_CRC = 195
CMD_INITIALIZE_COMPONENT = 193
CMD_SAVE_FIRMWARE = 196
CMD_APP_CHECK_DEVICE = 256


@dataclass(frozen=True)
class HidDevice:
    path: bytes
    kind: str
    product_id: int
    product: str
    usage_page: int
    usage: int
    bootloader: bool


def enumerate_devices() -> list[HidDevice]:
    import hid

    devices = []
    for value in hid.enumerate(VENDOR_ID, 0):
        product_id = int(value["product_id"])
        usage_page = int(value.get("usage_page") or 0)
        usage = int(value.get("usage") or 0)
        is_adapter = (
            product_id == ADAPTER_RUNTIME_PRODUCT_ID
            and usage_page == ADAPTER_USAGE_PAGE
            and usage == 1
        )
        is_controller = (
            product_id == CONTROLLER_PRODUCT_ID
            and usage_page == CONTROLLER_USAGE_PAGE
            and usage == CONTROLLER_USAGE
        )
        is_bootloader = product_id in BOOTLOADER_PRODUCT_IDS
        if is_adapter or is_controller or is_bootloader:
            devices.append(
                HidDevice(
                    path=value["path"],
                    kind=(
                        "adapter" if is_adapter else "controller" if is_controller else "bootloader"
                    ),
                    product_id=product_id,
                    product=str(value.get("product_string") or ""),
                    usage_page=usage_page,
                    usage=usage,
                    bootloader=is_bootloader,
                )
            )
    return devices


class AdapterUpdater:
    def __init__(self, device: HidDevice):
        import hid

        self.info = device
        self.bootloader = device.bootloader
        self.report_id = REPORT_ID_BOOT if self.bootloader else REPORT_ID_APP
        self.device: Any = hid.device()
        self.device.open_path(device.path)
        self.device.set_nonblocking(False)

    def close(self) -> None:
        self.device.close()

    def _send(self, packet: bytes) -> None:
        if len(packet) != PACKET_SIZE:
            raise ValueError(f"expected {PACKET_SIZE}-byte HID payload, got {len(packet)}")
        written = self.device.write(bytes([self.report_id]) + packet)
        if written not in (PACKET_SIZE, PACKET_SIZE + 1):
            raise OSError(f"short HID write: {written} bytes")

    def _read(self, timeout_ms: int = 3000) -> bytes:
        response = bytes(self.device.read(PACKET_SIZE + 1, timeout_ms))
        if not response:
            raise TimeoutError("timed out waiting for HID response")
        # HIDAPI includes the input report ID, which differs from the output ID.
        if len(response) == PACKET_SIZE + 1:
            response = response[1:]
        return response

    def _command(
        self,
        command: int,
        *,
        command_params: int = 0,
        data: bytes = b"",
        total_length: int = 0,
        offset: int = 0,
        packet_type: int = 5,
        timeout_ms: int = 3000,
        expect_response: bool = True,
        validate_response: bool = True,
    ) -> bytes:
        if len(data) > CHUNK_SIZE:
            raise ValueError(f"command payload exceeds {CHUNK_SIZE} bytes")
        packet = bytearray(PACKET_SIZE)
        packet[0] = packet_type
        struct.pack_into(
            "<HHHHII",
            packet,
            1,
            command,
            command_params,
            len(data),
            crc16_modbus(data) if data else 0,
            total_length,
            offset,
        )
        packet[17 : 17 + len(data)] = data
        self._send(packet)
        if not expect_response:
            return b""

        response = self._read(timeout_ms)
        if not validate_response:
            return response
        base = 2 if self.bootloader else 1
        if len(response) < base + 4:
            raise ValueError(f"short HID response: {response.hex()}")
        status, echoed_command = struct.unpack_from("<HH", response, base)
        if status != 0 or echoed_command != command:
            raise RuntimeError(
                f"device rejected command 0x{command:04x}: "
                f"status=0x{status:04x}, echo=0x{echoed_command:04x}, "
                f"response={response.hex()}"
            )
        return response

    def read_internal_product_id(self) -> int:
        try:
            response = self._command(CMD_READ_DEVICE_ID)
        except TimeoutError:
            if self.bootloader:
                raise
            product_id, _, _ = self.read_app_info()
            return product_id
        data_offset = 18 if self.bootloader else 17
        if len(response) < data_offset + 4:
            raise ValueError(f"device-ID response is truncated: {response.hex()}")
        return struct.unpack_from("<I", response, data_offset)[0]

    def read_app_info(self) -> tuple[int, int, int]:
        if self.bootloader:
            raise RuntimeError("app information is unavailable in bootloader mode")
        response = self._command(
            CMD_APP_CHECK_DEVICE,
            packet_type=4,
            validate_response=False,
        )
        if len(response) < 23 or response[0] != 4 or response[1] != 4 or response[4] != 1:
            raise ValueError(f"unexpected app-check response: {response.hex()}")
        version = struct.unpack_from("<H", response, 17)[0]
        beta = response[19]
        product_id = struct.unpack_from("<H", response, 21)[0]
        return product_id, version, beta

    def jump_to_bootloader(self) -> None:
        if self.bootloader:
            return
        self._command(
            CMD_JUMP_TO_BOOT,
            packet_type=4,
            expect_response=False,
        )

    def flash_segment(self, segment: FirmwareSegment) -> None:
        if not self.bootloader:
            raise RuntimeError("firmware writes are only permitted in bootloader mode")
        if segment.header.product_id != ADAPTER_INTERNAL_PRODUCT_ID:
            raise ValueError(
                f"firmware is for product 0x{segment.header.product_id:04x}, "
                f"not adapter 0x{ADAPTER_INTERNAL_PRODUCT_ID:04x}"
            )
        actual_product_id = self.read_internal_product_id()
        if actual_product_id != segment.header.product_id:
            raise RuntimeError(
                f"connected bootloader reports 0x{actual_product_id:04x}, "
                f"firmware requires 0x{segment.header.product_id:04x}"
            )

        self._command(
            CMD_ERASE_FLASH,
            total_length=segment.header.length,
            offset=segment.header.destination,
            timeout_ms=10_000,
        )
        written = 0
        while written < len(segment.payload):
            chunk = segment.payload[written : written + CHUNK_SIZE]
            self._command(
                CMD_WRITE_FLASH,
                data=chunk,
                total_length=segment.header.length,
                offset=segment.header.destination + written,
            )
            written += len(chunk)

        self._command(CMD_RESET, expect_response=False)


class ControllerUpdater(AdapterUpdater):
    def __init__(self, device: HidDevice):
        if device.kind != "controller":
            raise ValueError(f"expected a controller HID interface, got {device.kind}")
        super().__init__(device)

    def _erase(self, address: int, length: int) -> None:
        self._command(CMD_ERASE_FLASH, total_length=length, offset=address, timeout_ms=10_000)

    def _write(self, payload: bytes, address: int, total_length: int) -> None:
        written = 0
        while written < len(payload):
            chunk = payload[written : written + CHUNK_SIZE]
            self._command(
                CMD_WRITE_FLASH,
                data=chunk,
                total_length=total_length,
                offset=address + written,
            )
            written += len(chunk)

    def _read_page_crc(self, address: int, length: int = 4096) -> int:
        data = struct.pack("<III", address, length, 4096)
        response = self._command(
            CMD_READ_CRC,
            data=data,
            total_length=len(data),
            offset=address,
        )
        if len(response) < 19:
            raise ValueError(f"CRC response is truncated: {response.hex()}")
        return struct.unpack_from("<H", response, 17)[0]

    def flash_segments(self, segments: list[FirmwareSegment]) -> None:
        by_product = {segment.header.product_id: segment for segment in segments}
        expected = {CONTROLLER_PRODUCT_ID, CONTROLLER_SECONDARY_PRODUCT_ID}
        if set(by_product) != expected or len(segments) != 2:
            found = ", ".join(f"0x{value:04x}" for value in sorted(by_product))
            raise ValueError(f"controller firmware requires 0x600f and 0x6010; found {found}")
        actual_product_id = self.read_internal_product_id()
        if actual_product_id != CONTROLLER_PRODUCT_ID:
            raise RuntimeError(
                f"connected controller reports 0x{actual_product_id:04x}, expected 0x600f"
            )

        application = by_product[CONTROLLER_PRODUCT_ID]
        for address in range(0, len(application.payload), 4096):
            page = application.payload[address : address + 4096]
            if self._read_page_crc(address) == crc16_modbus(page):
                continue
            self._erase(address, len(page))
            self._write(page, address, application.header.length)

        secondary = by_product[CONTROLLER_SECONDARY_PRODUCT_ID]
        self._command(CMD_INITIALIZE_COMPONENT, command_params=0x8000)
        time.sleep(1)
        self._erase(secondary.header.destination, secondary.header.length)
        self._write(
            secondary.payload,
            secondary.header.destination,
            secondary.header.length,
        )

        metadata = struct.pack("<II", application.header.length, application.header.version)
        self._command(CMD_SAVE_FIRMWARE, data=metadata)
        self._command(CMD_RESET, expect_response=False)


def flash_adapter(path: Path, *, enter_bootloader: bool) -> None:
    segments = parse_firmware(path)
    if len(segments) != 1:
        raise ValueError(f"adapter firmware must have one segment, found {len(segments)}")
    segment = segments[0]
    if segment.header.product_id != ADAPTER_INTERNAL_PRODUCT_ID:
        raise ValueError(
            f"firmware is for product 0x{segment.header.product_id:04x}, not adapter 0x6011"
        )
    devices = enumerate_devices()
    bootloaders = [device for device in devices if device.bootloader]
    if len(bootloaders) > 1:
        raise RuntimeError("multiple compatible bootloaders found; disconnect all but the adapter")
    if not bootloaders:
        runtimes = [device for device in devices if device.kind == "adapter"]
        if not runtimes:
            raise RuntimeError("no 80ND adapter or compatible bootloader found")
        if len(runtimes) > 1:
            raise RuntimeError("multiple 80ND adapters found; disconnect all but one")
        if not enter_bootloader:
            raise RuntimeError(
                "adapter is in runtime mode; reconnect it while holding Pair, or pass "
                "--enter-bootloader"
            )
        updater = AdapterUpdater(runtimes[0])
        try:
            product_id, _, _ = updater.read_app_info()
            if product_id != ADAPTER_INTERNAL_PRODUCT_ID:
                raise RuntimeError(
                    f"runtime receiver reports 0x{product_id:04x}, expected adapter 0x6011"
                )
            updater.jump_to_bootloader()
        finally:
            updater.close()
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            bootloaders = [device for device in enumerate_devices() if device.bootloader]
            if len(bootloaders) > 1:
                raise RuntimeError(
                    "multiple compatible bootloaders found; disconnect all but the adapter"
                )
            if bootloaders:
                break
            time.sleep(0.25)
        if not bootloaders:
            raise TimeoutError("adapter did not re-enumerate in bootloader mode")

    updater = AdapterUpdater(bootloaders[0])
    try:
        updater.flash_segment(segment)
    finally:
        updater.close()


def flash_controller(path: Path) -> None:
    segments = parse_firmware(path)
    product_ids = [segment.header.product_id for segment in segments]
    if len(segments) != 2 or set(product_ids) != {
        CONTROLLER_PRODUCT_ID,
        CONTROLLER_SECONDARY_PRODUCT_ID,
    }:
        found = ", ".join(f"0x{value:04x}" for value in product_ids)
        raise ValueError(f"controller firmware requires 0x600f and 0x6010; found {found}")
    controllers = [device for device in enumerate_devices() if device.kind == "controller"]
    if not controllers:
        raise RuntimeError("no 80ND controller runtime HID interface found")
    if len(controllers) > 1:
        raise RuntimeError("multiple 80ND controllers found; disconnect all but one")
    updater = ControllerUpdater(controllers[0])
    try:
        updater.flash_segments(segments)
    finally:
        updater.close()


def probe_device(kind: str) -> tuple[int, int, int]:
    matches = [device for device in enumerate_devices() if device.kind == kind]
    if not matches:
        raise RuntimeError(f"no 80ND {kind} HID interface found")
    if len(matches) > 1:
        raise RuntimeError(f"multiple 80ND {kind} interfaces found")
    updater = ControllerUpdater(matches[0]) if kind == "controller" else AdapterUpdater(matches[0])
    try:
        return updater.read_app_info()
    finally:
        updater.close()
