import pytest

from numogram.tx import tx, parse


@pytest.mark.parametrize("n,expected", [
    (1, ""),
    (2, ":"),
    (3, "(:)"),
    (4, "::"),
    (5, "((:))"),
    (6, ":(:)"),
    (7, "(::)"),
    (8, ":::"),
    (9, "(:)(:)"),
    (10, ":((:))"),
    (11, "(((:)))"),  # 11 = p_5 -> (tx(5))
    (12, "::(:)"),
])
def test_tic_xenotation(n, expected):
    assert tx(n) == expected


def test_tx_round_trips():
    for n in range(1, 500):
        assert parse(tx(n)) == n


def test_tx_rejects_zero():
    with pytest.raises(ValueError):
        tx(0)
