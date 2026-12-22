# Adapter 1.03 Findings

Input is `firmware/80nd-adapter/1.03/unpacked/files/app.bin`, loaded at
`0x01e000c0` as JieLi pi32v2.

Confirmed data surfaces include:

- Runtime modules `btctrler`, `H4_Controller`, `hci_controller`, `btstack`,
  `link_layer`, `dongle`, `uart`, `sys_event`, and `systimer`.
- Controller personalities for Nintendo Pro Controller, Xbox Bluetooth
  Gamepad, Sony-style Wireless Controller, and the receiver's XUSB mode.
- USB VID `0x2dc8` with runtime PID `0x310b` and update/internal PID `0x6011`.
- Vendor HID 63-byte input report `0x02` and output report `0x81`.
- Product string `8BitDo UM 2 Receiver`.
- Filesystem mounts for `btif`, `LINKEY`, and `cfg_tool.bin`.
- A compiled `autotest` path referenced from code at `0x01e197c8`.
- An `upgrade success` state string.
- SHA-256 support in the linked runtime, without evidence that it authenticates
  firmware updates.

The decrypted bootloader separately exposes read, erase, write, flash CRC,
reset, USB HID, and UART update operations. No asymmetric signature object or
verification path was identified in the JLFS image or bootloader strings.
