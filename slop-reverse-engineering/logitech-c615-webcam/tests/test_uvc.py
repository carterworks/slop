import pytest

from logitech_c615.uvc import extension_units, split_descriptors


def test_splits_descriptors() -> None:
    data = bytes.fromhex("03010204050607")
    descriptors = split_descriptors(data)
    assert [descriptor.raw for descriptor in descriptors] == [
        bytes.fromhex("030102"),
        bytes.fromhex("04050607"),
    ]


def test_rejects_invalid_descriptor_length() -> None:
    with pytest.raises(ValueError, match="invalid descriptor length"):
        split_descriptors(bytes.fromhex("050102"))


def test_parses_extension_unit() -> None:
    descriptor = bytes.fromhex(
        "1a240603e48e67690f41db40a8507420d7d8240e02010201a503"
    )
    units = extension_units(descriptor)
    assert len(units) == 1
    assert units[0].unit_id == 3
    assert str(units[0].guid) == "e48e6769-0f41-db40-a850-7420d7d8240e"
    assert units[0].controls == bytes.fromhex("a5")
