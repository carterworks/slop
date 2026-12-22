import argparse
import json

import usb.core

from .device import find_device, probe_firmware_info, snapshot


def _device_or_exit():
    device = find_device()
    if device is None:
        raise SystemExit("Logitech C615 (046d:082c) not found")
    return device


def main() -> None:
    parser = argparse.ArgumentParser(description="Logitech C615 inspection utility")
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("identify", help="enumerate USB and UVC descriptors without writes")
    subparsers.add_parser("firmware-info", help="read firmware version and CRC using UVC GET_CUR")
    args = parser.parse_args()

    try:
        if args.command == "identify":
            result = snapshot(_device_or_exit())
        else:
            result = probe_firmware_info(_device_or_exit())
    except (usb.core.NoBackendError, usb.core.USBError) as error:
        raise SystemExit(f"USB read failed: {error}") from error
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
