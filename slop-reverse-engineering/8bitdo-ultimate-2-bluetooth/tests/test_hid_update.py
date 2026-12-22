import struct

from eightbitdo_80nd.hid_update import AdapterUpdater


class FakeUpdater(AdapterUpdater):
    def __init__(self, response: bytes):
        self.bootloader = False
        self.response = response
        self.sent = b""

    def _send(self, packet: bytes) -> None:
        self.sent = packet

    def _read(self, timeout_ms: int = 3000) -> bytes:
        return self.response


def test_command_packet_layout_and_crc() -> None:
    response = bytearray(63)
    struct.pack_into("<HH", response, 1, 0, 3)
    updater = FakeUpdater(bytes(response))

    updater._command(3, data=b"123456789", total_length=100, offset=46)

    assert len(updater.sent) == 63
    assert updater.sent[0] == 5
    assert struct.unpack_from("<HHHHII", updater.sent, 1) == (3, 0, 9, 0x4B37, 100, 46)
    assert updater.sent[17:26] == b"123456789"
