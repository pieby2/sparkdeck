"""Shortest toggle distances, indexed by the bit mask of unlit cells."""
from collections import deque
from functools import lru_cache


@lru_cache(maxsize=2)
def distances(size):
    masks = []
    for pos in range(size ** 2):
        r, c = divmod(pos, size)
        masks.append(sum(1 << i for i in range(size ** 2)
                         if abs(i // size - r) + abs(i % size - c) <= 1))
    result = {0: 0}
    queue = deque([0])
    while queue:
        state = queue.popleft()
        for mask in masks:
            nxt = state ^ mask
            if nxt not in result:
                result[nxt] = result[state] + 1
                queue.append(nxt)
    return result


def valid_grid(size, moves, board):
    if type(size) is not int or size not in (3, 4) or type(moves) is not int or moves < 1:
        return False
    if not isinstance(board, list) or len(board) != size ** 2:
        return False
    if any(type(v) is not int or v not in (0, 1) for v in board):
        return False
    state = sum(1 << i for i, v in enumerate(board) if not v)
    return distances(size).get(state) == moves


@lru_cache(maxsize=4)
def boards_at_par(size, moves):
    return tuple(bits for bits, depth in distances(size).items() if depth == moves)
