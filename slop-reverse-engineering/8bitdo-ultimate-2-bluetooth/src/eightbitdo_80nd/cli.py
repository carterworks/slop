from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict
from pathlib import Path

from .api import FirmwareRelease, download_release, fetch_products, fetch_releases
from .firmware import crc16_modbus, parse_firmware
from .hid_update import enumerate_devices, flash_adapter, flash_controller, probe_device
from .jieli import repack_adapter, unpack_adapter


def _release_for_version(releases: list[FirmwareRelease], version: str | None) -> FirmwareRelease:
    if not releases:
        raise RuntimeError("the server returned no firmware releases")
    if version is None:
        return releases[0]
    for release in releases:
        if release.display_version == version:
            return release
    available = ", ".join(release.display_version for release in releases)
    raise RuntimeError(f"version {version!r} was not found; available versions: {available}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="eightbitdo-80nd")
    subparsers = parser.add_subparsers(dest="command", required=True)

    products_parser = subparsers.add_parser("products", help="query the current HTTPS product API")
    products_parser.add_argument("--json", action="store_true")

    catalog_parser = subparsers.add_parser("catalog", help="query firmware releases")
    catalog_parser.add_argument("--type", type=int, default=97, dest="device_type")
    catalog_parser.add_argument("--include-beta", action="store_true")
    catalog_parser.add_argument("--json", action="store_true")

    download_parser = subparsers.add_parser("download", help="download and verify firmware")
    download_parser.add_argument("--type", type=int, default=97, dest="device_type")
    download_parser.add_argument("--include-beta", action="store_true")
    download_parser.add_argument("--version")
    download_parser.add_argument("--output", type=Path)
    inspect_parser = subparsers.add_parser("inspect", help="inspect a local firmware image")
    inspect_parser.add_argument("firmware", type=Path)
    inspect_parser.add_argument("--json", action="store_true")

    unpack_parser = subparsers.add_parser(
        "unpack-adapter", help="decrypt and extract an 80ND adapter JLFS image"
    )
    unpack_parser.add_argument("firmware", type=Path)
    unpack_parser.add_argument("output", type=Path)

    repack_parser = subparsers.add_parser(
        "repack-adapter", help="replace app.bin and rebuild a protected adapter image"
    )
    repack_parser.add_argument("firmware", type=Path, help="original adapter .dat")
    repack_parser.add_argument("application", type=Path, help="replacement app.bin")
    repack_parser.add_argument("output", type=Path, help="output .dat")

    subparsers.add_parser("devices", help="enumerate matching HID devices without opening them")

    probe_parser = subparsers.add_parser("probe", help="read a device's internal product ID")
    probe_parser.add_argument("device", choices=("controller", "adapter"))

    flash_parser = subparsers.add_parser("flash-adapter", help="write firmware to an adapter")
    flash_parser.add_argument("firmware", type=Path)
    flash_parser.add_argument("--enter-bootloader", action="store_true")
    flash_parser.add_argument(
        "--yes-i-understand-this-writes-firmware",
        action="store_true",
        dest="confirmed",
    )

    controller_parser = subparsers.add_parser(
        "flash-controller", help="write both controller firmware components"
    )
    controller_parser.add_argument("firmware", type=Path)
    controller_parser.add_argument(
        "--yes-i-understand-this-writes-firmware",
        action="store_true",
        dest="confirmed",
    )

    args = parser.parse_args(argv)
    try:
        if args.command == "products":
            products = fetch_products()
            if args.json:
                print(json.dumps(products, indent=2, ensure_ascii=False))
            else:
                for product in products:
                    print(
                        f"{product['product_code']:5} type={product['firmware_type']:3} "
                        f"{product['product_name']}"
                    )
            return 0

        if args.command == "catalog":
            releases = fetch_releases(args.device_type, args.include_beta)
            if args.json:
                print(json.dumps([asdict(release) for release in releases], indent=2))
            else:
                for release in releases:
                    kind = f" beta={release.beta}" if release.beta else ""
                    print(
                        f"{release.display_version} {release.date} {release.size} bytes "
                        f"size-MD5={release.md5}{kind}"
                    )
            return 0

        if args.command == "inspect":
            values = []
            for segment in parse_firmware(args.firmware):
                values.append(
                    {
                        "offset": segment.offset,
                        "version_raw": segment.header.version,
                        "version": f"{segment.header.version_number / 100:.2f}",
                        "beta": segment.header.beta,
                        "destination": segment.header.destination,
                        "length": segment.header.length,
                        "product_id": segment.header.product_id,
                        "reserved1": segment.header.reserved1,
                        "revision": segment.header.revision,
                        "reserved2": segment.header.reserved2,
                        "payload_crc16_modbus": crc16_modbus(segment.payload),
                    }
                )
            if args.json:
                print(json.dumps(values, indent=2))
            else:
                for index, value in enumerate(values, 1):
                    print(
                        f"segment {index}: pid=0x{value['product_id']:04x} "
                        f"version={value['version']} beta={value['beta']} "
                        f"destination=0x{value['destination']:08x} "
                        f"length=0x{value['length']:x}"
                    )
            return 0

        if args.command == "unpack-adapter":
            manifest = unpack_adapter(args.firmware, args.output)
            print(f"extracted JLFSv{manifest['fs_version']} image to {args.output}")
            print(f"chipkey: 0x{manifest['chipkey']:04x}")
            print(f"entry point: 0x{manifest['entry_point']:08x}")
            return 0

        if args.command == "repack-adapter":
            repack_adapter(args.firmware, args.application, args.output)
            print(f"wrote and verified protected adapter firmware: {args.output}")
            return 0

        if args.command == "devices":
            for device in enumerate_devices():
                print(
                    f"{device.kind:10} 2dc8:{device.product_id:04x} "
                    f"usage={device.usage_page:04x}:{device.usage:04x} {device.product}"
                )
            return 0

        if args.command == "probe":
            product_id, version, beta = probe_device(args.device)
            print(f"{args.device} internal product ID: 0x{product_id:04x}")
            print(f"{args.device} installed version: {version / 100:.2f} beta={beta}")
            return 0

        if args.command == "flash-adapter":
            if not args.confirmed:
                raise RuntimeError(
                    "refusing to write firmware without --yes-i-understand-this-writes-firmware"
                )
            flash_adapter(args.firmware, enter_bootloader=args.enter_bootloader)
            print("adapter firmware update completed")
            return 0

        if args.command == "flash-controller":
            if not args.confirmed:
                raise RuntimeError(
                    "refusing to write firmware without --yes-i-understand-this-writes-firmware"
                )
            flash_controller(args.firmware)
            print("controller firmware update completed")
            return 0

        release = _release_for_version(
            fetch_releases(args.device_type, args.include_beta), args.version
        )
        output = args.output or Path(release.url).name
        md5, sha256 = download_release(release, output)
        print(f"saved {output}")
        print(f"content MD5    {md5}")
        print(f"content SHA256 {sha256}")
        print(f"vendor size MD5 {release.md5}")
        return 0
    except (OSError, ValueError, RuntimeError) as error:
        parser.error(str(error))
    return 2


if __name__ == "__main__":
    sys.exit(main())
