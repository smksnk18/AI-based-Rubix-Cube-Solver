/**
 * Web Worker for Rubik's Cube Solver
 * Runs IDA* search off the main thread to keep UI responsive
 */

importScripts('cube.js', 'solver.js');

self.onmessage = function (e) {
    const { type, state, maxDepth } = e.data;

    if (type === 'solve') {
        const result = solveCube(state, maxDepth || 25, function (progress) {
            self.postMessage(progress);
        });

        if (result) {
            self.postMessage({
                type: 'solution',
                solution: result.solution,
                solutionString: result.solutionString,
                nodesExplored: result.nodesExplored,
                time: result.time
            });
        } else {
            self.postMessage({
                type: 'noSolution',
                message: 'No solution found within depth limit'
            });
        }
    }
};
