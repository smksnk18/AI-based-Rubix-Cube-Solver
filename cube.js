/**
 * Rubik's Cube Core Engine
 * 
 * State: 54-element array, 6 faces × 9 stickers each.
 * Face order: U(0-8), R(9-17), F(18-26), D(27-35), L(36-44), B(45-53)
 * 
 * Sticker layout per face:
 *   0 1 2
 *   3 4 5
 *   6 7 8
 */

const COLORS = ['W', 'R', 'G', 'Y', 'O', 'B'];
const COLOR_NAMES = { W: 'white', R: 'red', G: 'green', Y: 'yellow', O: 'orange', B: 'blue' };
const COLOR_HEX = { W: '#FFFFFF', R: '#C41E3A', G: '#009E60', Y: '#FFD500', O: '#FF5800', B: '#0051BA' };

const MOVE_NAMES = [
    'U', "U'", 'U2', 'D', "D'", 'D2',
    'L', "L'", 'L2', 'R', "R'", 'R2',
    'F', "F'", 'F2', 'B', "B'", 'B2'
];

// Which face axis each move belongs to (for pruning same-axis consecutive moves)
const MOVE_AXIS = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2];

// Inverse move mapping
const INVERSE_MOVE = [1, 0, 2, 4, 3, 5, 7, 6, 8, 10, 9, 11, 13, 12, 14, 16, 15, 17];

const FACE_NAMES = ['U', 'R', 'F', 'D', 'L', 'B'];
const FACE_CENTER_INDICES = { U: 4, R: 13, F: 22, D: 31, L: 40, B: 49 };

const CORNER_FACELETS = [
    [8, 9, 20],    // URF
    [6, 18, 38],   // UFL
    [0, 36, 47],   // ULB
    [2, 45, 11],   // UBR
    [29, 26, 15],  // DFR
    [27, 44, 24],  // DLF
    [33, 53, 42],  // DBL
    [35, 17, 51]   // DRB
];

const CORNER_COLORS = [
    ['U', 'R', 'F'],
    ['U', 'F', 'L'],
    ['U', 'L', 'B'],
    ['U', 'B', 'R'],
    ['D', 'F', 'R'],
    ['D', 'L', 'F'],
    ['D', 'B', 'L'],
    ['D', 'R', 'B']
];

const EDGE_FACELETS = [
    [5, 10],   // UR
    [7, 19],   // UF
    [3, 37],   // UL
    [1, 46],   // UB
    [32, 16],  // DR
    [28, 25],  // DF
    [30, 43],  // DL
    [34, 52],  // DB
    [23, 12],  // FR
    [21, 41],  // FL
    [50, 39],  // BL
    [48, 14]   // BR
];

const EDGE_COLORS = [
    ['U', 'R'],
    ['U', 'F'],
    ['U', 'L'],
    ['U', 'B'],
    ['D', 'R'],
    ['D', 'F'],
    ['D', 'L'],
    ['D', 'B'],
    ['F', 'R'],
    ['F', 'L'],
    ['B', 'L'],
    ['B', 'R']
];

/**
 * Pre-compute all 18 moves as full index permutations for speed.
 * perms[i] = array of 54 indices such that newState[j] = oldState[perms[i][j]]
 */
const MOVE_PERMS = [];

function indexToSticker(index) {
    const face = Math.floor(index / 9);
    const offset = index % 9;
    const row = Math.floor(offset / 3);
    const col = offset % 3;

    switch (face) {
        case 0: return { pos: [col - 1, 1, row - 1], normal: [0, 1, 0] };      // U
        case 1: return { pos: [1, 1 - row, 1 - col], normal: [1, 0, 0] };      // R
        case 2: return { pos: [col - 1, 1 - row, 1], normal: [0, 0, 1] };      // F
        case 3: return { pos: [col - 1, -1, 1 - row], normal: [0, -1, 0] };    // D
        case 4: return { pos: [-1, 1 - row, col - 1], normal: [-1, 0, 0] };    // L
        case 5: return { pos: [1 - col, 1 - row, -1], normal: [0, 0, -1] };    // B
        default: throw new Error(`Invalid sticker index: ${index}`);
    }
}

function stickerToIndex(pos, normal) {
    const [x, y, z] = pos;
    const [nx, ny, nz] = normal;
    let face, row, col;

    if (ny === 1) {
        face = 0; row = z + 1; col = x + 1;
    } else if (nx === 1) {
        face = 1; row = 1 - y; col = 1 - z;
    } else if (nz === 1) {
        face = 2; row = 1 - y; col = x + 1;
    } else if (ny === -1) {
        face = 3; row = 1 - z; col = x + 1;
    } else if (nx === -1) {
        face = 4; row = 1 - y; col = z + 1;
    } else if (nz === -1) {
        face = 5; row = 1 - y; col = 1 - x;
    } else {
        throw new Error(`Invalid sticker normal: ${normal}`);
    }

    return face * 9 + row * 3 + col;
}

function rotateVector(vector, axis, turns) {
    let [x, y, z] = vector;
    const normalizedTurns = ((turns % 4) + 4) % 4;

    for (let i = 0; i < normalizedTurns; i++) {
        if (axis === 'x') {
            [x, y, z] = [x, -z, y];
        } else if (axis === 'y') {
            [x, y, z] = [z, y, -x];
        } else {
            [x, y, z] = [-y, x, z];
        }
    }

    return [x, y, z];
}

function buildBaseMovePerm(axis, layerValue, quarterTurns) {
    const perm = new Array(54);

    for (let oldIndex = 0; oldIndex < 54; oldIndex++) {
        const sticker = indexToSticker(oldIndex);
        const axisIndex = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
        const isOnLayer = sticker.pos[axisIndex] === layerValue;

        const newPos = isOnLayer ? rotateVector(sticker.pos, axis, quarterTurns) : sticker.pos.slice();
        const newNormal = isOnLayer ? rotateVector(sticker.normal, axis, quarterTurns) : sticker.normal.slice();
        const newIndex = stickerToIndex(newPos, newNormal);
        perm[newIndex] = oldIndex;
    }

    return perm;
}

(function buildPerms() {
    const baseMoves = [
        { axis: 'y', layer: 1, cwTurns: 3 },   // U
        { axis: 'y', layer: -1, cwTurns: 1 },  // D
        { axis: 'x', layer: -1, cwTurns: 1 },  // L
        { axis: 'x', layer: 1, cwTurns: 3 },   // R
        { axis: 'z', layer: 1, cwTurns: 3 },   // F
        { axis: 'z', layer: -1, cwTurns: 1 }   // B
    ];

    for (const move of baseMoves) {
        MOVE_PERMS.push(buildBaseMovePerm(move.axis, move.layer, move.cwTurns));
        MOVE_PERMS.push(buildBaseMovePerm(move.axis, move.layer, (4 - move.cwTurns) % 4));
        MOVE_PERMS.push(buildBaseMovePerm(move.axis, move.layer, 2));
    }
})();

/**
 * Create a solved cube state
 */
function createSolvedCube() {
    const state = new Array(54);
    for (let f = 0; f < 6; f++) {
        for (let i = 0; i < 9; i++) {
            state[f * 9 + i] = COLORS[f];
        }
    }
    return state;
}

/**
 * Apply a move (by index 0-17) to a state, returning a NEW state
 */
function applyMove(state, moveIdx) {
    const perm = MOVE_PERMS[moveIdx];
    const newState = new Array(54);
    for (let i = 0; i < 54; i++) {
        newState[i] = state[perm[i]];
    }
    return newState;
}

/**
 * Apply a move in-place (mutates state)
 */
function applyMoveInPlace(state, moveIdx) {
    const perm = MOVE_PERMS[moveIdx];
    const old = state.slice();
    for (let i = 0; i < 54; i++) {
        state[i] = old[perm[i]];
    }
}

/**
 * Check if a state is solved (each face uniform)
 */
function isSolved(state) {
    for (let f = 0; f < 6; f++) {
        const base = f * 9;
        const c = state[base];
        for (let i = 1; i < 9; i++) {
            if (state[base + i] !== c) return false;
        }
    }
    return true;
}

/**
 * Parse a move string like "R U' F2" into array of move indices
 */
function parseMoves(str) {
    const tokens = str.trim().split(/\s+/);
    return tokens.map(t => {
        const idx = MOVE_NAMES.indexOf(t);
        if (idx === -1) throw new Error(`Unknown move: ${t}`);
        return idx;
    });
}

/**
 * Convert array of move indices to string
 */
function movesToString(moveIndices) {
    return moveIndices.map(i => MOVE_NAMES[i]).join(' ');
}

/**
 * Apply a sequence of moves to a state, returning new state
 */
function applyMoves(state, moveIndices) {
    let s = state.slice();
    for (const m of moveIndices) {
        s = applyMove(s, m);
    }
    return s;
}

/**
 * Generate a scramble of N random moves (avoiding immediate inverses)
 */
function generateScramble(numMoves) {
    const moves = [];
    let lastAxis = -1;
    for (let i = 0; i < numMoves; i++) {
        let m;
        do {
            m = Math.floor(Math.random() * 18);
        } while (MOVE_AXIS[m] === lastAxis);
        moves.push(m);
        lastAxis = MOVE_AXIS[m];
    }
    return moves;
}

function normalizeState(state) {
    if (Array.isArray(state)) return state.slice();
    if (typeof state === 'string') return state.split('');
    return null;
}

function countColors(state) {
    const counts = {};
    COLORS.forEach(color => {
        counts[color] = 0;
    });

    for (const color of state) {
        if (counts[color] !== undefined) {
            counts[color]++;
        }
    }

    return counts;
}

function permutationParity(permutation) {
    let inversions = 0;
    for (let i = 0; i < permutation.length; i++) {
        for (let j = i + 1; j < permutation.length; j++) {
            if (permutation[i] > permutation[j]) inversions++;
        }
    }
    return inversions % 2;
}

function buildCenterMapping(state) {
    const centers = {};
    const colorToFace = {};
    const errors = [];
    const duplicateCenters = [];

    for (const face of FACE_NAMES) {
        const color = state[FACE_CENTER_INDICES[face]];
        centers[face] = color;

        if (!COLORS.includes(color)) {
            errors.push(`Center ${face} has invalid color "${color ?? '?'}".`);
            continue;
        }

        if (colorToFace[color]) {
            duplicateCenters.push(color);
            continue;
        }

        colorToFace[color] = face;
    }

    if (duplicateCenters.length > 0) {
        const names = [...new Set(duplicateCenters)].map(color => COLOR_NAMES[color] || color);
        errors.push(`Center mapping is inconsistent: ${names.join(', ')} appear on multiple centers.`);
    }

    const missingCenterColors = COLORS.filter(color => !Object.prototype.hasOwnProperty.call(colorToFace, color));
    if (missingCenterColors.length > 0) {
        const names = missingCenterColors.map(color => COLOR_NAMES[color] || color);
        errors.push(`Center mapping is incomplete: missing ${names.join(', ')} center${names.length > 1 ? 's' : ''}.`);
    }

    return { centers, colorToFace, errors };
}

function convertStateToKociemba(state) {
    const normalizedState = normalizeState(state);
    if (!normalizedState || normalizedState.length !== 54) {
        return {
            isValid: false,
            facelets: null,
            centers: null,
            errors: ['Cube state must contain exactly 54 stickers.']
        };
    }

    const { centers, colorToFace, errors } = buildCenterMapping(normalizedState);
    const facelets = [];

    normalizedState.forEach((color, index) => {
        const face = colorToFace[color];
        if (!face) {
            errors.push(`Sticker ${index + 1} uses color "${color ?? '?'}", which does not match any center.`);
            facelets.push('?');
            return;
        }
        facelets.push(face);
    });

    return {
        isValid: errors.length === 0,
        facelets: facelets.join(''),
        centers,
        errors
    };
}

function validateCubeState(state) {
    const normalizedState = normalizeState(state);
    const errors = [];
    const warnings = [];

    if (!normalizedState || normalizedState.length !== 54) {
        return {
            isValid: false,
            errors: ['Cube state must contain exactly 54 stickers.'],
            warnings,
            counts: {},
            centers: {},
            facelets: null
        };
    }

    const counts = countColors(normalizedState);
    for (const color of COLORS) {
        if (counts[color] !== 9) {
            errors.push(`${COLOR_NAMES[color]} must appear exactly 9 times (found ${counts[color]}).`);
        }
    }

    const conversion = convertStateToKociemba(normalizedState);
    if (conversion.errors.length > 0) {
        errors.push(...conversion.errors);
    }

    if (errors.length > 0) {
        return {
            isValid: false,
            errors,
            warnings,
            counts,
            centers: conversion.centers || {},
            facelets: conversion.facelets
        };
    }

    const facelets = conversion.facelets.split('');
    const cornerPermutation = new Array(8);
    const cornerOrientation = new Array(8);
    const seenCorners = new Set();
    const edgePermutation = new Array(12);
    const edgeOrientation = new Array(12);
    const seenEdges = new Set();

    for (let position = 0; position < CORNER_FACELETS.length; position++) {
        const stickers = CORNER_FACELETS[position].map(index => facelets[index]);
        const lookupKey = stickers.slice().sort().join('');
        const cubieIndex = CORNER_COLORS.findIndex(colors => colors.slice().sort().join('') === lookupKey);

        if (cubieIndex === -1) {
            errors.push(`Corner at position ${position + 1} has an impossible color combination.`);
            continue;
        }

        if (seenCorners.has(cubieIndex)) {
            errors.push('A corner piece is duplicated, so the cube permutation is impossible.');
            continue;
        }

        seenCorners.add(cubieIndex);
        cornerPermutation[position] = cubieIndex;

        const twist = stickers.findIndex(color => color === 'U' || color === 'D');
        if (twist === -1) {
            errors.push(`Corner at position ${position + 1} is missing its U/D sticker.`);
            continue;
        }

        cornerOrientation[position] = twist % 3;
    }

    for (let position = 0; position < EDGE_FACELETS.length; position++) {
        const stickers = EDGE_FACELETS[position].map(index => facelets[index]);
        const lookupKey = stickers.slice().sort().join('');
        const cubieIndex = EDGE_COLORS.findIndex(colors => colors.slice().sort().join('') === lookupKey);

        if (cubieIndex === -1) {
            errors.push(`Edge at position ${position + 1} has an impossible color combination.`);
            continue;
        }

        if (seenEdges.has(cubieIndex)) {
            errors.push('An edge piece is duplicated, so the cube permutation is impossible.');
            continue;
        }

        seenEdges.add(cubieIndex);
        edgePermutation[position] = cubieIndex;

        let orientation = 0;
        if (stickers[0] === 'U' || stickers[0] === 'D') {
            orientation = 0;
        } else if (stickers[1] === 'U' || stickers[1] === 'D') {
            orientation = 1;
        } else {
            orientation = (stickers[0] === 'F' || stickers[0] === 'B') ? 0 : 1;
        }
        edgeOrientation[position] = orientation;
    }

    if (seenCorners.size !== 8 && errors.length === 0) {
        errors.push('One or more corner pieces are missing from the cube state.');
    }

    if (seenEdges.size !== 12 && errors.length === 0) {
        errors.push('One or more edge pieces are missing from the cube state.');
    }

    if (errors.length === 0) {
        const edgeOrientationSum = edgeOrientation.reduce((sum, value) => sum + value, 0);
        const cornerOrientationSum = cornerOrientation.reduce((sum, value) => sum + value, 0);

        if (edgeOrientationSum % 2 !== 0) {
            errors.push('Edge orientation parity is invalid.');
        }

        if (cornerOrientationSum % 3 !== 0) {
            errors.push('Corner twist parity is invalid.');
        }

        if (permutationParity(cornerPermutation) !== permutationParity(edgePermutation)) {
            errors.push('Corner and edge permutation parity do not match.');
        }
    }

    return {
        isValid: errors.length === 0,
        errors,
        warnings,
        counts,
        centers: conversion.centers,
        facelets: conversion.facelets
    };
}

// Export for use in Web Worker and browser
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        COLORS, COLOR_NAMES, COLOR_HEX, MOVE_NAMES, MOVE_AXIS, INVERSE_MOVE, MOVE_PERMS,
        createSolvedCube, applyMove, applyMoveInPlace, isSolved,
        parseMoves, movesToString, applyMoves, generateScramble,
        convertStateToKociemba, validateCubeState
    };
}
