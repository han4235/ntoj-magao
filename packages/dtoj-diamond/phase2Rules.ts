import type { ItemRarity } from './rules';

// =============================================================================
// 二期游戏 ④：合成大紫钻 2048（确定性 PRNG 重演，防改包刷分）
// =============================================================================

export const GAME2048_TICKET_COST = 20;
export const GAME2048_MAX_MOVES = 2000;
export const GAME2048_DURATION_SEC = 180;

export type Dir2048 = 'U' | 'D' | 'L' | 'R';

export interface Game2048RewardSpec {
    grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';
    gradeTitle: string;
    rewardDiamonds: number;
    dropMinRarity: ItemRarity | null;
}

/** 确定性 32-bit PRNG（mulberry32），供服务端与前端共享生成完全一致的新方块序列 */
export function createSeededRng(seed: number): () => number {
    let a = (seed >>> 0) || 0x9e3779b9;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function spawn2048Tile(board: number[], rng: () => number): number[] {
    const empty: number[] = [];
    for (let i = 0; i < 16; i++) {
        if (board[i] === 0) empty.push(i);
    }
    if (!empty.length) return board;
    const next = board.slice();
    const pickIdx = empty[Math.floor(rng() * empty.length)];
    next[pickIdx] = rng() < 0.9 ? 4 : 8;
    return next;
}

export function init2048Board(seed: number): { board: number[]; rng: () => number } {
    const rng = createSeededRng(seed);
    let board = Array.from({ length: 16 }, () => 0);
    board = spawn2048Tile(board, rng);
    board = spawn2048Tile(board, rng);
    return { board, rng };
}

function slideLineLeft(line: number[]): { line: number[]; gained: number; moved: boolean } {
    const nonZero = line.filter((v) => v > 0);
    const out: number[] = [];
    let gained = 0;
    for (let i = 0; i < nonZero.length; i++) {
        if (i + 1 < nonZero.length && nonZero[i] === nonZero[i + 1]) {
            const merged = nonZero[i] * 2;
            out.push(merged);
            gained += merged;
            i += 1;
        } else {
            out.push(nonZero[i]);
        }
    }
    while (out.length < 4) out.push(0);
    const moved = out.some((v, idx) => v !== line[idx]);
    return { line: out, gained, moved };
}

export function slide2048Board(
    board: readonly number[],
    dir: Dir2048,
): { board: number[]; gained: number; moved: boolean } {
    const next = Array.from({ length: 16 }, () => 0);
    let totalGained = 0;
    let anyMoved = false;

    for (let i = 0; i < 4; i++) {
        const line: number[] = [];
        for (let j = 0; j < 4; j++) {
            const idx = dir === 'L'
                ? i * 4 + j
                : dir === 'R'
                    ? i * 4 + (3 - j)
                    : dir === 'U'
                        ? j * 4 + i
                        : (3 - j) * 4 + i;
            line.push(board[idx] || 0);
        }
        const res = slideLineLeft(line);
        totalGained += res.gained;
        if (res.moved) anyMoved = true;
        for (let j = 0; j < 4; j++) {
            const idx = dir === 'L'
                ? i * 4 + j
                : dir === 'R'
                    ? i * 4 + (3 - j)
                    : dir === 'U'
                        ? j * 4 + i
                        : (3 - j) * 4 + i;
            next[idx] = res.line[j];
        }
    }
    return { board: next, gained: totalGained, moved: anyMoved };
}

export function canMove2048(board: readonly number[]): boolean {
    for (let i = 0; i < 16; i++) {
        if (board[i] === 0) return true;
        const r = Math.floor(i / 4);
        const c = i % 4;
        if (c < 3 && board[i] === board[i + 1]) return true;
        if (r < 3 && board[i] === board[i + 4]) return true;
    }
    return false;
}

export function replay2048Game(
    seed: number,
    moves: readonly Dir2048[],
): { board: number[]; score: number; maxTile: number; validMoves: number; gameOver: boolean } {
    const { board: startBoard, rng } = init2048Board(seed);
    let board = startBoard;
    let score = 0;
    let validMoves = 0;
    const limit = Math.min(moves.length, GAME2048_MAX_MOVES);
    for (let i = 0; i < limit; i++) {
        const d = moves[i];
        if (d !== 'U' && d !== 'D' && d !== 'L' && d !== 'R') continue;
        const res = slide2048Board(board, d);
        if (!res.moved) continue;
        score += res.gained;
        validMoves += 1;
        board = spawn2048Tile(res.board, rng);
    }
    let maxTile = 0;
    for (const v of board) if (v > maxTile) maxTile = v;
    return {
        board,
        score,
        maxTile,
        validMoves,
        gameOver: !canMove2048(board),
    };
}

export function evaluate2048Reward(maxTile: number): Game2048RewardSpec {
    if (maxTile >= 2048) {
        return { grade: 'S+', gradeTitle: '👑 王者神钻 2048 宝箱', rewardDiamonds: 38, dropMinRarity: 'SR' };
    }
    if (maxTile >= 1024) {
        return { grade: 'S', gradeTitle: '🌟 1024 神钻宝箱', rewardDiamonds: 28, dropMinRarity: 'R' };
    }
    if (maxTile >= 512) {
        return { grade: 'A', gradeTitle: '💎 512 圣晶宝箱', rewardDiamonds: 20, dropMinRarity: 'N' };
    }
    if (maxTile >= 256) {
        return { grade: 'B', gradeTitle: '⚡ 256 星辉宝箱', rewardDiamonds: 14, dropMinRarity: 'N' };
    }
    if (maxTile >= 128) {
        return { grade: 'C', gradeTitle: '✨ 128 曜石礼袋', rewardDiamonds: 8, dropMinRarity: null };
    }
    return { grade: 'D', gradeTitle: '🪨 紫矿参与鼓励', rewardDiamonds: 4, dropMinRarity: null };
}

// =============================================================================
// 二期游戏 ⑤：迷宫贪吃蛇·宝库（16×14 迷宫、90秒限时、服务端反作弊核验）
// =============================================================================

export const SNAKE_TICKET_COST = 25;
export const SNAKE_DURATION_SEC = 90;
export const SNAKE_COLS = 16;
export const SNAKE_ROWS = 14;
export const SNAKE_GEM_SCORE = 10;
export const SNAKE_KEY_SCORE = 30;
export const SNAKE_MAX_KEYS = 3;

export interface SnakeMapDef {
    id: string;
    name: string;
    cols: number;
    rows: number;
    walls: Array<[number, number]>;
    traps: Array<[number, number]>;
    startSnake: Array<[number, number]>;
    startDir: 'R' | 'L' | 'U' | 'D';
}

export const SNAKE_MAPS: readonly SnakeMapDef[] = [
    {
        id: 'vault-pillars',
        name: '四柱紫晶宝库',
        cols: SNAKE_COLS,
        rows: SNAKE_ROWS,
        walls: [
            [4, 3], [4, 4], [5, 3],
            [11, 3], [11, 4], [10, 3],
            [4, 10], [4, 9], [5, 10],
            [11, 10], [11, 9], [10, 10],
        ],
        traps: [[7, 2], [8, 11], [2, 7], [13, 6]],
        startSnake: [[5, 7], [4, 7], [3, 7]],
        startDir: 'R',
    },
    {
        id: 'vault-corridor',
        name: '双廊秘境金库',
        cols: SNAKE_COLS,
        rows: SNAKE_ROWS,
        walls: [
            [6, 3], [7, 3], [8, 3], [9, 3],
            [6, 10], [7, 10], [8, 10], [9, 10],
            [3, 6], [3, 7],
            [12, 6], [12, 7],
        ],
        traps: [[7, 6], [8, 7], [2, 2], [13, 11]],
        startSnake: [[6, 5], [5, 5], [4, 5]],
        startDir: 'R',
    },
    {
        id: 'vault-cross',
        name: '十字星光宝殿',
        cols: SNAKE_COLS,
        rows: SNAKE_ROWS,
        walls: [
            [7, 4], [8, 4],
            [7, 9], [8, 9],
            [4, 6], [4, 7],
            [11, 6], [11, 7],
        ],
        traps: [[3, 3], [12, 3], [3, 10], [12, 10]],
        startSnake: [[7, 6], [6, 6], [5, 6]],
        startDir: 'R',
    },
];

export interface SnakeRewardSpec {
    grade: 'S' | 'A' | 'B' | 'C';
    gradeTitle: string;
    rewardDiamonds: number;
    dropMinRarity: ItemRarity | null;
}

export function clampAndValidateSnakeReport(input: {
    gemsEaten: number;
    keysCollected: number;
    elapsedSec: number;
    serverElapsedSec: number;
}): { gemsEaten: number; keysCollected: number; score: number; elapsedSec: number } {
    const safeServerSec = Math.max(1, Math.min(SNAKE_DURATION_SEC + 12, Math.floor(input.serverElapsedSec)));
    const safeElapsed = Math.max(0, Math.min(SNAKE_DURATION_SEC, Math.floor(input.elapsedSec || 0), safeServerSec + 2));
    const maxPossibleGems = Math.min(60, Math.floor(safeServerSec * 1.8) + 2);
    const gemsEaten = Math.max(0, Math.min(maxPossibleGems, Math.floor(input.gemsEaten || 0)));
    const maxPossibleKeys = Math.min(SNAKE_MAX_KEYS, Math.floor(gemsEaten / 3));
    const keysCollected = Math.max(0, Math.min(maxPossibleKeys, Math.floor(input.keysCollected || 0)));
    const score = gemsEaten * SNAKE_GEM_SCORE + keysCollected * SNAKE_KEY_SCORE;
    return { gemsEaten, keysCollected, score, elapsedSec: safeElapsed };
}

export function evaluateSnakeReward(score: number, keysCollected: number): SnakeRewardSpec {
    if (score >= 220 && keysCollected >= 3) {
        return { grade: 'S', gradeTitle: '👑 史诗紫晶宝库（S级）', rewardDiamonds: 45, dropMinRarity: 'SR' };
    }
    if (score >= 150 && keysCollected >= 2) {
        return { grade: 'A', gradeTitle: '🌟 黄金密室宝库（A级）', rewardDiamonds: 32, dropMinRarity: 'R' };
    }
    if (score >= 80 || keysCollected >= 1) {
        return { grade: 'B', gradeTitle: '💎 水晶寻宝礼箱（B级）', rewardDiamonds: 20, dropMinRarity: 'N' };
    }
    return { grade: 'C', gradeTitle: '🐍 迷宫探索鼓励', rewardDiamonds: 6, dropMinRarity: null };
}

// =============================================================================
// 二期游戏 ⑥：代码指令寻路（积木指令编程 + 周期激光 + 服务端权威模拟器）
// =============================================================================

export const PATHFINDER_TICKET_COST = 25;
export const PATHFINDER_MAX_BLOCKS = 30;
export const PATHFINDER_MAX_STEPS = 120;

export type RobotDir = 'N' | 'E' | 'S' | 'W';

export type PathfinderBlock =
    | { op: 'F' | 'L' | 'R' | 'W' }
    | { op: 'REPEAT'; times: number; body: Array<{ op: 'F' | 'L' | 'R' | 'W' }> };

export interface PathfinderLaser {
    x: number;
    y: number;
    /** 'even': 偶数步(0,2,4...)开启危险，奇数步关闭可通行；'odd': 奇数步(1,3,5...)开启危险，偶数步关闭可通行 */
    activeOn: 'even' | 'odd';
}

export interface PathfinderLevelDef {
    id: string;
    name: string;
    difficulty: 'standard' | 'king';
    cols: number;
    rows: number;
    start: { x: number; y: number; dir: RobotDir };
    goal: { x: number; y: number };
    walls: Array<[number, number]>;
    gems: Array<[number, number]>;
    lasers: PathfinderLaser[];
    parBlocks: number;
    hint: string;
}

export const PATHFINDER_LEVELS: readonly PathfinderLevelDef[] = [
    // ---------- 星耀标准图（5 关，7×7） ----------
    {
        id: 'star-1',
        name: '折线晶廊',
        difficulty: 'standard',
        cols: 7,
        rows: 7,
        start: { x: 1, y: 5, dir: 'E' },
        goal: { x: 5, y: 1 },
        walls: [
            [1, 3], [2, 3], [3, 3], [4, 3],
            [3, 4],
        ],
        gems: [[3, 5], [5, 5], [5, 3]],
        lasers: [{ x: 5, y: 2, activeOn: 'odd' }],
        parBlocks: 6,
        hint: '用循环前进直达右下角，再左转北上穿越周期激光！',
    },
    {
        id: 'star-2',
        name: '阶梯算法阵',
        difficulty: 'standard',
        cols: 7,
        rows: 7,
        start: { x: 1, y: 5, dir: 'E' },
        goal: { x: 5, y: 1 },
        walls: [
            [1, 4], [2, 3], [3, 2], [4, 1],
            [3, 5], [4, 4], [5, 3],
        ],
        gems: [[2, 5], [3, 4], [4, 3], [5, 2]],
        lasers: [],
        parBlocks: 5,
        hint: '观察每级阶梯的重复模式：「前进→左转→前进→右转」套一个循环 ×4！',
    },
    {
        id: 'star-3',
        name: '脉冲回廊',
        difficulty: 'standard',
        cols: 7,
        rows: 7,
        start: { x: 0, y: 3, dir: 'E' },
        goal: { x: 6, y: 3 },
        walls: [
            [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [6, 2],
            [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4],
        ],
        gems: [[1, 3], [3, 3], [5, 3]],
        lasers: [
            { x: 2, y: 3, activeOn: 'even' },
            { x: 4, y: 3, activeOn: 'even' },
        ],
        parBlocks: 4,
        hint: '偶数步激光开启！先用「等待 1 步」错开相位，再用循环一路冲过双激光！',
    },
    {
        id: 'star-4',
        name: '回字宝库',
        difficulty: 'standard',
        cols: 7,
        rows: 7,
        start: { x: 1, y: 1, dir: 'E' },
        goal: { x: 1, y: 5 },
        walls: [
            [2, 2], [3, 2], [4, 2],
            [2, 3], [3, 3], [4, 3],
            [2, 4], [3, 4], [4, 4],
            [0, 2], [0, 3], [0, 4],
        ],
        gems: [[5, 1], [5, 5], [3, 5]],
        lasers: [{ x: 5, y: 3, activeOn: 'odd' }],
        parBlocks: 9,
        hint: '沿外环顺时针绕过中心石柱：东进 4 步 → 右转 → 南进 4 步 → 右转 → 西进 4 步。',
    },
    {
        id: 'star-5',
        name: '双弯激光门',
        difficulty: 'standard',
        cols: 7,
        rows: 7,
        start: { x: 1, y: 6, dir: 'N' },
        goal: { x: 5, y: 0 },
        walls: [
            [2, 5], [2, 4],
            [4, 2], [4, 1],
            [0, 3], [6, 3],
        ],
        gems: [[1, 3], [3, 3], [5, 3]],
        lasers: [{ x: 3, y: 3, activeOn: 'odd' }],
        parBlocks: 8,
        hint: '先北上 3 步到中线，右转过中心激光，再左转北上冲刺终点！',
    },

    // ---------- 王者专属极速高难图（3 关，8×8） ----------
    {
        id: 'king-1',
        name: '王者·双频阶梯阵',
        difficulty: 'king',
        cols: 8,
        rows: 8,
        start: { x: 0, y: 6, dir: 'E' },
        goal: { x: 6, y: 1 },
        walls: [
            [1, 5], [2, 4], [3, 3], [4, 2], [5, 1],
            [3, 6], [4, 5], [5, 4], [6, 3],
        ],
        gems: [[2, 6], [3, 5], [4, 4], [5, 3], [6, 2]],
        lasers: [
            { x: 1, y: 6, activeOn: 'odd' },
        ],
        parBlocks: 7,
        hint: '王者级阶梯 + 入口脉冲激光：先等待 1 步错拍穿激光，再用 1 个 5 次循环一口气穿完 5 级阶梯！',
    },
    {
        id: 'king-2',
        name: '王者·蛇形雷霆谷',
        difficulty: 'king',
        cols: 8,
        rows: 8,
        start: { x: 1, y: 1, dir: 'E' },
        goal: { x: 6, y: 6 },
        walls: [
            [1, 2], [2, 2], [3, 2], [4, 2], [5, 2],
            [2, 4], [3, 4], [4, 4], [5, 4], [6, 4],
            [2, 5], [3, 5], [4, 5], [5, 5],
        ],
        gems: [[6, 1], [6, 3], [1, 3], [1, 6]],
        lasers: [
            { x: 4, y: 1, activeOn: 'even' },
            { x: 3, y: 3, activeOn: 'odd' },
        ],
        parBlocks: 11,
        hint: 'Z 字形穿越三层峡谷，注意每层激光的奇偶节拍，必要时插 1 步等待！',
    },
    {
        id: 'king-3',
        name: '王者·星环试炼场',
        difficulty: 'king',
        cols: 8,
        rows: 8,
        start: { x: 1, y: 6, dir: 'N' },
        goal: { x: 3, y: 4 },
        walls: [
            [2, 2], [3, 2], [4, 2], [5, 2],
            [5, 3], [5, 4], [5, 5],
            [2, 5], [4, 5],
            [2, 3], [2, 4],
        ],
        gems: [[1, 1], [6, 1], [6, 6], [3, 6]],
        lasers: [
            { x: 1, y: 3, activeOn: 'even' },
            { x: 6, y: 4, activeOn: 'odd' },
        ],
        parBlocks: 14,
        hint: '绕外环集齐 4 颗紫晶后从下方缺口进入内环核心，精准控制激光节拍！',
    },
];

export interface PathfinderStepFrame {
    step: number;
    x: number;
    y: number;
    dir: RobotDir;
    collectedGems: string[];
    hit?: 'wall' | 'laser' | 'bounds';
}

export interface PathfinderSimResult {
    solved: boolean;
    blocksUsed: number;
    stepsUsed: number;
    collectedCount: number;
    totalGems: number;
    reachedGoal: boolean;
    failReason: string;
    frames: PathfinderStepFrame[];
}

const DIR_ORDER: readonly RobotDir[] = ['N', 'E', 'S', 'W'];
const DIR_DELTA: Record<RobotDir, [number, number]> = {
    N: [0, -1],
    E: [1, 0],
    S: [0, 1],
    W: [-1, 0],
};

export function countPathfinderBlocks(program: readonly PathfinderBlock[]): number {
    let count = 0;
    for (const blk of program) {
        if (!blk || typeof blk !== 'object') continue;
        if (blk.op === 'REPEAT') {
            count += 1;
            if (Array.isArray(blk.body)) count += blk.body.length;
        } else {
            count += 1;
        }
    }
    return count;
}

export function flattenPathfinderOps(program: readonly PathfinderBlock[]): Array<'F' | 'L' | 'R' | 'W'> {
    const ops: Array<'F' | 'L' | 'R' | 'W'> = [];
    for (const blk of program) {
        if (!blk || typeof blk !== 'object') continue;
        if (blk.op === 'REPEAT') {
            const times = Math.max(1, Math.min(8, Math.floor(Number(blk.times) || 1)));
            const body = Array.isArray(blk.body) ? blk.body : [];
            for (let t = 0; t < times; t++) {
                for (const sub of body) {
                    if (sub && (sub.op === 'F' || sub.op === 'L' || sub.op === 'R' || sub.op === 'W')) {
                        ops.push(sub.op);
                        if (ops.length >= PATHFINDER_MAX_STEPS) return ops;
                    }
                }
            }
        } else if (blk.op === 'F' || blk.op === 'L' || blk.op === 'R' || blk.op === 'W') {
            ops.push(blk.op);
            if (ops.length >= PATHFINDER_MAX_STEPS) return ops;
        }
    }
    return ops;
}

export function simulatePathfinderProgram(
    level: PathfinderLevelDef,
    program: readonly PathfinderBlock[],
): PathfinderSimResult {
    const blocksUsed = countPathfinderBlocks(program);
    const ops = flattenPathfinderOps(program);
    const wallSet = new Set(level.walls.map(([x, y]) => `${x},${y}`));
    const gemSet = new Set(level.gems.map(([x, y]) => `${x},${y}`));
    const laserMap = new Map<string, 'even' | 'odd'>(
        level.lasers.map((l) => [`${l.x},${l.y}`, l.activeOn]),
    );

    let x = level.start.x;
    let y = level.start.y;
    let dir: RobotDir = level.start.dir;
    const collected = new Set<string>();
    const startKey = `${x},${y}`;
    if (gemSet.has(startKey)) collected.add(startKey);

    const frames: PathfinderStepFrame[] = [{
        step: 0,
        x,
        y,
        dir,
        collectedGems: [...collected],
    }];

    for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        const step = i + 1;
        if (op === 'L') {
            dir = DIR_ORDER[(DIR_ORDER.indexOf(dir) + 3) % 4];
        } else if (op === 'R') {
            dir = DIR_ORDER[(DIR_ORDER.indexOf(dir) + 1) % 4];
        } else if (op === 'F') {
            const [dx, dy] = DIR_DELTA[dir];
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= level.cols || ny >= level.rows) {
                frames.push({ step, x, y, dir, collectedGems: [...collected], hit: 'bounds' });
                return {
                    solved: false,
                    blocksUsed,
                    stepsUsed: step,
                    collectedCount: collected.size,
                    totalGems: gemSet.size,
                    reachedGoal: false,
                    failReason: '机器人撞到了迷宫边界！',
                    frames,
                };
            }
            if (wallSet.has(`${nx},${ny}`)) {
                frames.push({ step, x, y, dir, collectedGems: [...collected], hit: 'wall' });
                return {
                    solved: false,
                    blocksUsed,
                    stepsUsed: step,
                    collectedCount: collected.size,
                    totalGems: gemSet.size,
                    reachedGoal: false,
                    failReason: '机器人撞到了障碍石墙！',
                    frames,
                };
            }
            x = nx;
            y = ny;
        }
        // 检查落脚格（含原地转向/等待）是否触发当前步数的周期激光
        const posKey = `${x},${y}`;
        const laserMode = laserMap.get(posKey);
        if (laserMode) {
            const isLaserOn = laserMode === 'even' ? (step % 2 === 0) : (step % 2 === 1);
            if (isLaserOn) {
                frames.push({ step, x, y, dir, collectedGems: [...collected], hit: 'laser' });
                return {
                    solved: false,
                    blocksUsed,
                    stepsUsed: step,
                    collectedCount: collected.size,
                    totalGems: gemSet.size,
                    reachedGoal: false,
                    failReason: `第 ${step} 步触发了周期激光！试试用「等待 1 步」错开节拍。`,
                    frames,
                };
            }
        }
        if (gemSet.has(posKey)) collected.add(posKey);
        frames.push({ step, x, y, dir, collectedGems: [...collected] });

        if (x === level.goal.x && y === level.goal.y && collected.size === gemSet.size) {
            return {
                solved: true,
                blocksUsed,
                stepsUsed: step,
                collectedCount: collected.size,
                totalGems: gemSet.size,
                reachedGoal: true,
                failReason: '',
                frames,
            };
        }
    }

    const reachedGoal = x === level.goal.x && y === level.goal.y;
    const solved = reachedGoal && collected.size === gemSet.size;
    return {
        solved,
        blocksUsed,
        stepsUsed: ops.length,
        collectedCount: collected.size,
        totalGems: gemSet.size,
        reachedGoal,
        failReason: solved
            ? ''
            : (!reachedGoal
                ? '指令执行完毕，机器人尚未到达终点传送门。'
                : `已到终点，但还有 ${gemSet.size - collected.size} 颗紫晶宝石未收集！`),
        frames,
    };
}

export interface PathfinderRewardSpec {
    grade: 'S+' | 'S' | 'A' | 'C';
    gradeTitle: string;
    rewardDiamonds: number;
    dropMinRarity: ItemRarity | null;
}

export function evaluatePathfinderReward(
    isKing: boolean,
    blocksUsed: number,
    parBlocks: number,
    solved: boolean,
): PathfinderRewardSpec {
    if (!solved) {
        return { grade: 'C', gradeTitle: '🤖 编程挑战参与鼓励', rewardDiamonds: 6, dropMinRarity: null };
    }
    const isOptimal = blocksUsed > 0 && blocksUsed <= parBlocks;
    if (isKing) {
        return isOptimal
            ? { grade: 'S+', gradeTitle: '👑 王者极速最优解（S+）', rewardDiamonds: 50, dropMinRarity: 'SR' }
            : { grade: 'S', gradeTitle: '🌟 王者高难图通关（S级）', rewardDiamonds: 36, dropMinRarity: 'R' };
    }
    return isOptimal
        ? { grade: 'S', gradeTitle: '🏆 最短代码最优解（S级）', rewardDiamonds: 42, dropMinRarity: 'SR' }
        : { grade: 'A', gradeTitle: '⚡ 星耀寻路通关（A级）', rewardDiamonds: 30, dropMinRarity: 'R' };
}
