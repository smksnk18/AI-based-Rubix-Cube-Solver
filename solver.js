/**
 * Multi-Heuristic IDA* Solver for the Rubik's Cube
 * 
 * Key improvement: uses Math.max of 4 heuristics (not weighted average)
 * for much stronger pruning and dramatically faster solving.
 */

// Depends on: cube.js (COLORS, MOVE_NAMES, MOVE_AXIS, INVERSE_MOVE, MOVE_PERMS, 
//             createSolvedCube, applyMove, isSolved)

/**
 * h1: Misplaced Stickers
 * Count stickers not matching goal, divided by 8.
 * Each move permutes 20 stickers, so /8 is aggressively pruning
 * (slightly inadmissible, but fast).
 */
function hMisplaced(state, goal) {
    let count = 0;
    for (let i = 0; i < 54; i++) {
        if (state[i] !== goal[i]) count++;
    }
    return count / 8;
}

/**
 * h2: Face Uniformity
 * For each face: 9 - frequency(most common color on that face),
 * sum all faces, divided by 3.
 * Strongly correlates with how far the cube is from solved.
 */
function hFaceUniformity(state) {
    let total = 0;
    for (let f = 0; f < 6; f++) {
        const counts = {};
        let maxCount = 0;
        const base = f * 9;
        for (let i = 0; i < 9; i++) {
            const c = state[base + i];
            counts[c] = (counts[c] || 0) + 1;
            if (counts[c] > maxCount) maxCount = counts[c];
        }
        total += (9 - maxCount);
    }
    return total / 3;
}

/**
 * h3: Edge Orientation
 * An edge is "correctly oriented" if its primary sticker matches
 * the center color of the face it's on.
 */
const EDGE_POSITIONS = [
    // U-layer edges
    [1, 46],   // U-B
    [3, 37],   // U-L
    [5, 10],   // U-R
    [7, 19],   // U-F
    // D-layer edges
    [28, 25],  // D-F
    [30, 43],  // D-L
    [32, 16],  // D-R
    [34, 52],  // D-B
    // Middle-layer edges (equator)
    [21, 41],  // F-L
    [23, 12],  // F-R
    [48, 14],  // B-R
    [50, 39],  // B-L
];

function hEdgeOrientation(state, goal) {
    let misoriented = 0;
    for (const [idx1, idx2] of EDGE_POSITIONS) {
        const face1 = Math.floor(idx1 / 9);
        const center1 = goal[face1 * 9 + 4];
        if (state[idx1] !== center1) {
            misoriented++;
        }
    }
    return misoriented / 3;
}

/**
 * h4: Corner Permutation
 * Count corners that don't have the correct set of 3 colors
 * (ignoring orientation — just position). Divided by 4 since
 * each move cycles 4 corners.
 */
const CORNER_INDICES = [
    [0, 47, 36],   // UBL
    [2, 11, 45],   // UBR
    [6, 38, 18],   // UFL
    [8, 20, 9],    // UFR
    [27, 24, 44],  // DFL
    [29, 15, 26],  // DFR
    [33, 42, 53],  // DBL
    [35, 17, 51],  // DBR
];

function hCornerPermutation(state, goal) {
    let misplaced = 0;
    for (const indices of CORNER_INDICES) {
        // Get colors at this corner position in current state and goal
        const sc = [state[indices[0]], state[indices[1]], state[indices[2]]].sort();
        const gc = [goal[indices[0]], goal[indices[1]], goal[indices[2]]].sort();
        // If different set of colors, the wrong corner is here
        if (sc[0] !== gc[0] || sc[1] !== gc[1] || sc[2] !== gc[2]) {
            misplaced++;
        }
    }
    return misplaced / 4;
}

/**
 * Combined heuristic: MAX of all 4 components.
 * 
 * Using Math.max (instead of weighted average) is crucial:
 * - Weighted average DILUTES the strongest signal
 * - Math.max always picks the most informative heuristic
 * - Produces higher initial bounds, so IDA* starts closer to solution depth
 * - Dramatically reduces iterations and total nodes explored
 */
function heuristic(state, goal) {
    const h1 = hMisplaced(state, goal);
    const h2 = hFaceUniformity(state);
    const h3 = hEdgeOrientation(state, goal);
    const h4 = hCornerPermutation(state, goal);
    return Math.max(h1, h2, h3, h4);
}

/**
 * Move pruning: prevent redundant move sequences.
 * Prune if:
 *  - Same face as last move (e.g., R followed by R' is pointless)
 *  - Same axis and current face < last face (enforces U before D, etc.)
 */
function shouldPrune(moveIdx, lastMoveIdx) {
    if (lastMoveIdx === -1) return false;

    const axis = MOVE_AXIS[moveIdx];
    const lastAxis = MOVE_AXIS[lastMoveIdx];

    if (axis !== lastAxis) return false;

    const face = Math.floor(moveIdx / 3);
    const lastFace = Math.floor(lastMoveIdx / 3);

    if (face === lastFace) return true;
    if (face < lastFace) return true;

    return false;
}

/**
 * IDA* Solver
 * Returns { solution, nodesExplored, time, solutionString } or null
 */
function solveCube(scrambledState, maxDepth = 20, progressCallback = null) {
    const goal = createSolvedCube();
    const startTime = performance.now();
    let nodesExplored = 0;

    if (isSolved(scrambledState)) {
        return {
            solution: [],
            nodesExplored: 0,
            time: 0,
            solutionString: ''
        };
    }

    const h0 = heuristic(scrambledState, goal);
    let bound = Math.max(1, Math.ceil(h0));

    const path = [];
    const states = [scrambledState.slice()];

    function search(g, bound, lastMove) {
        nodesExplored++;

        const currentState = states[states.length - 1];
        const h = heuristic(currentState, goal);
        const f = g + h;

        if (f > bound) return f;

        if (isSolved(currentState)) return -1; // found!

        // Progress updates every 50k nodes
        if (progressCallback && nodesExplored % 50000 === 0) {
            progressCallback({
                type: 'progress',
                nodesExplored,
                currentBound: bound,
                currentDepth: g,
                elapsed: performance.now() - startTime
            });
        }

        let minExceeded = Infinity;

        for (let m = 0; m < 18; m++) {
            if (shouldPrune(m, lastMove)) continue;

            const newState = applyMove(currentState, m);

            path.push(m);
            states.push(newState);

            const result = search(g + 1, bound, m);

            if (result === -1) return -1;
            if (result < minExceeded) minExceeded = result;

            path.pop();
            states.pop();
        }

        return minExceeded;
    }

    while (bound <= maxDepth) {
        if (progressCallback) {
            progressCallback({
                type: 'newBound',
                bound,
                nodesExplored,
                elapsed: performance.now() - startTime
            });
        }

        const result = search(0, bound, -1);

        if (result === -1) {
            const elapsed = performance.now() - startTime;
            return {
                solution: path.slice(),
                nodesExplored,
                time: elapsed,
                solutionString: path.map(i => MOVE_NAMES[i]).join(' ')
            };
        }

        if (result === Infinity) break;

        bound = result;
    }

    return null;
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { hMisplaced, hFaceUniformity, hEdgeOrientation, hCornerPermutation, heuristic, solveCube };
}
