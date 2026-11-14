"""Barker's Tic Xenotation: 2 is ':', the k-th prime is '(' tx(k) ')', products concatenate."""

from functools import cache


def _factorise(n: int) -> list[int]:
    fs, p = [], 2
    while p * p <= n:
        while n % p == 0:
            fs.append(p)
            n //= p
        p += 1
    if n > 1:
        fs.append(n)
    return fs


@cache
def _prime_index(p: int) -> int:
    """1-based index of prime p (2 -> 1, 3 -> 2, 5 -> 3, ...)."""
    return sum(1 for q in range(2, p + 1) if len(_factorise(q)) == 1)


def tx(n: int) -> str:
    if n < 1:
        raise ValueError("Tic Xenotation is defined for n >= 1")
    return "".join(":" if p == 2 else f"({tx(_prime_index(p))})" for p in _factorise(n))


@cache
def _nth_prime(k: int) -> int:
    count, q = 0, 1
    while count < k:
        q += 1
        if len(_factorise(q)) == 1:
            count += 1
    return q


def parse(s: str) -> int:
    """Inverse of tx; also the structure the glyph renderer walks."""
    return _value(_tree(s))


def tree(s: str) -> list:
    """Parse into a nested list: ':' leaves and sub-lists for (...)."""
    return _tree(s)


def _tree(s: str) -> list:
    stack: list[list] = [[]]
    for c in s:
        if c == ":":
            stack[-1].append(":")
        elif c == "(":
            stack.append([])
        elif c == ")":
            inner = stack.pop()
            stack[-1].append(inner)
    return stack[0]


def _value(items: list) -> int:
    v = 1
    for it in items:
        v *= 2 if it == ":" else _nth_prime(_value(it))
    return v
