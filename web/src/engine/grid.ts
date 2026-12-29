// A bit marks an unlit cell. A tap is its own inverse, so a BFS from zero
// gives the shortest route back to the goal for every reachable board.
const cache = new Map<number, Map<number, number[]>>();

function masks(size: number) {
  return Array.from({ length: size ** 2 }, (_, i) => {
    let mask = 1 << i;
    if (i >= size) mask |= 1 << (i - size);
    if (i + size < size ** 2) mask |= 1 << (i + size);
    if (i % size) mask |= 1 << (i - 1);
    if (i % size < size - 1) mask |= 1 << (i + 1);
    return mask;
  });
}

function routes(size: 3 | 4) {
  const existing = cache.get(size);
  if (existing) return existing;
  const paths = new Map<number, number[]>([[0, []]]);
  const taps = masks(size);
  // Map iteration visits appended states in insertion order.
  for (const [state, path] of paths) {
    taps.forEach((mask, i) => {
      const next = state ^ mask;
      if (!paths.has(next)) paths.set(next, [i, ...path]);
    });
  }
  cache.set(size, paths);
  return paths;
}

export function solveGrid(board: number[], size: 3 | 4): readonly number[] | undefined {
  if (!Array.isArray(board) || board.length !== size ** 2 ||
      !board.every(v => v === 0 || v === 1)) return undefined;
  const state = board.reduce<number>((bits, v, i) => bits | ((1 - v) << i), 0);
  return routes(size).get(state);
}

export function randomGrid(size: 3 | 4, moves: number) {
  const pool = [...routes(size)].filter(([, path]) => path.length === moves);
  const [bits] = pool[Math.floor(Math.random() * pool.length)];
  return Array.from({ length: size ** 2 }, (_, i) => 1 - ((bits >> i) & 1));
}

export function tapGrid(board: number[], size: 3 | 4, pos: number) {
  const mask = masks(size)[pos];
  return board.map((v, i) => v ^ ((mask >> i) & 1));
}
