import os
from typing import Any

import usb.backend.libusb1
import usb.core
import usb.util

from . import PID, VID
from .uvc import extension_units


FIRMWARE_INFO_GUIDS = {
    "e48e6769-0f41-db40-a850-7420d7d8240e",
    "82066163-7050-ab49-b8cc-b3855e8d221e",
}
UVC_GET_CUR = 0x81
UVC_CLASS_INTERFACE_IN = 0xA1


def find_device():
    backend = None
    if library_path := os.environ.get("LIBUSB_PATH"):
        backend = usb.backend.libusb1.get_backend(find_library=lambda _: library_path)
    return usb.core.find(idVendor=VID, idProduct=PID, backend=backend)


def _safe_string(device, index: int) -> str | None:
    if not index:
        return None
    try:
        return usb.util.get_string(device, index)
    except usb.core.USBError:
        return None


def snapshot(device) -> dict[str, Any]:
    configurations = []
    for configuration in device:
        interfaces = []
        for interface in configuration:
            endpoints = [
                {
                    "address": endpoint.bEndpointAddress,
                    "attributes": endpoint.bmAttributes,
                    "max_packet_size": endpoint.wMaxPacketSize,
                    "interval": endpoint.bInterval,
                }
                for endpoint in interface
            ]
            units = []
            if interface.bInterfaceClass == 0x0E and interface.bInterfaceSubClass == 0x01:
                units = [
                    {
                        "unit_id": unit.unit_id,
                        "guid": str(unit.guid),
                        "controls": unit.controls.hex(),
                    }
                    for unit in extension_units(bytes(interface.extra_descriptors))
                ]
            interfaces.append(
                {
                    "number": interface.bInterfaceNumber,
                    "alternate_setting": interface.bAlternateSetting,
                    "class": interface.bInterfaceClass,
                    "subclass": interface.bInterfaceSubClass,
                    "protocol": interface.bInterfaceProtocol,
                    "extension_units": units,
                    "endpoints": endpoints,
                }
            )
        configurations.append(
            {
                "value": configuration.bConfigurationValue,
                "attributes": configuration.bmAttributes,
                "max_power_ma": configuration.bMaxPower * 2,
                "interfaces": interfaces,
            }
        )
    return {
        "vendor_id": device.idVendor,
        "product_id": device.idProduct,
        "usb_version_bcd": device.bcdUSB,
        "device_release_bcd": device.bcdDevice,
        "device_class": device.bDeviceClass,
        "device_subclass": device.bDeviceSubClass,
        "device_protocol": device.bDeviceProtocol,
        "manufacturer": _safe_string(device, device.iManufacturer),
        "product": _safe_string(device, device.iProduct),
        "serial_number": _safe_string(device, device.iSerialNumber),
        "configurations": configurations,
    }


def _get_xu_control(device, interface_number: int, unit_id: int, selector: int, size: int) -> bytes:
    value = selector << 8
    index = (unit_id << 8) | interface_number
    return bytes(
        device.ctrl_transfer(
            UVC_CLASS_INTERFACE_IN,
            UVC_GET_CUR,
            value,
            index,
            size,
            timeout=1000,
        )
    )


def probe_firmware_info(device) -> dict[str, Any]:
    for configuration in device:
        for interface in configuration:
            if interface.bInterfaceClass != 0x0E or interface.bInterfaceSubClass != 0x01:
                continue
            for unit in extension_units(bytes(interface.extra_descriptors)):
                if str(unit.guid) not in FIRMWARE_INFO_GUIDS:
                    continue
                version = _get_xu_control(device, interface.bInterfaceNumber, unit.unit_id, 1, 4)
                crc = _get_xu_control(device, interface.bInterfaceNumber, unit.unit_id, 2, 2)
                return {
                    "extension_unit": unit.unit_id,
                    "extension_guid": str(unit.guid),
                    "version_raw": version.hex(),
                    "version": f"{version[1]}.{version[0]}.{int.from_bytes(version[2:4], 'little')}",
                    "crc_raw": crc.hex(),
                    "crc": int.from_bytes(crc, "little"),
                }
    raise RuntimeError("the C615 firmware-information extension unit was not found")
