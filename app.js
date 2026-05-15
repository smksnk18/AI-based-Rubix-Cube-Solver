/**
 * Rubik's Cube UI Controller
 * Handles 3D rendering, user interactions, manual input, and solver integration
 */

// ========== STATE ==========
let cubeState = createSolvedCube();
let solvedState = createSolvedCube();
let preSolveState = null; // snapshot taken before solving (for rewind)
let solutionMoves = [];
let solutionIndex = 0;
let isPlaying = false;
let playInterval = null;
let worker = null;
let isSolving = false;
let solveTimeoutId = null;
let scrambleMoves = [];
let pendingLocalSolve = null;

const API_BASE_URL = 'http://127.0.0.1:5000';
const FACE_TO_COLOR = { U: 'W', R: 'R', F: 'G', D: 'Y', L: 'O', B: 'B' };

// Camera Mode State
let isCameraMode = false;
const SCAN_ORDER = ['U', 'D', 'F', 'R', 'B', 'L'];
let currentScanIndex = 0;
const scannedFacesData = {};
let isCapturingFace = false;

// Face Editor State (for post-capture corrections)
let editorFace = null;        // which face is open in the editor ('U','R',...)
let editorColors = [];        // working copy of that face's 9 colors
let editorSelectedColor = 'W';
let popoverFace = null;       // which face the badge popover is showing

// Manual Input State
let manualState = createSolvedCube(); // separate buffer for manual editing
let manualFaceIdx = 0; // 0-5: which face we're editing
let selectedColor = 'W';
const FACE_INFO = [
    { name: 'Up', color: 'White', icon: '⬆', center: 'W' },
    { name: 'Right', color: 'Red', icon: '➡', center: 'R' },
    { name: 'Front', color: 'Green', icon: '🔲', center: 'G' },
    { name: 'Down', color: 'Yellow', icon: '⬇', center: 'Y' },
    { name: 'Left', color: 'Orange', icon: '⬅', center: 'O' },
    { name: 'Back', color: 'Blue', icon: '🔙', center: 'B' }
];

// Direction guidance: tells user how to rotate cube from current face to the next
const ROTATION_GUIDE = {
    0: { arrow: '⇅', direction: 'FLIP', text: 'Flip cube UP twice to show YELLOW face', cssClass: 'dir-flip' },
    1: { arrow: '⬇', direction: 'DOWN', text: 'Tilt cube DOWN once to show GREEN face', cssClass: 'dir-down' },
    2: { arrow: '⬅', direction: 'LEFT', text: 'Rotate cube LEFT to show RED face', cssClass: 'dir-left' },
    3: { arrow: '⬅', direction: 'LEFT', text: 'Rotate cube LEFT to show BLUE face', cssClass: 'dir-left' },
    4: { arrow: '⬅', direction: 'LEFT', text: 'Rotate cube LEFT to show ORANGE face', cssClass: 'dir-left' }
};

// Camera rotation
let rotX = -25;
let rotY = 35;
let rotZ = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartRotX = 0;
let dragStartRotY = 0;
let moveAnimationOffset = { x: 0, y: 0, z: 0, scale: 1 };
let isMoveAnimating = false;

// ========== INITIALIZATION ==========
document.addEventListener('DOMContentLoaded', () => {
    buildCube3D();
    renderCube();
    setupEventListeners();
    updateStats();

    // Initialize the worker
    initWorker();
});

function initWorker() {
    worker = new Worker('worker.js');
    worker.onmessage = handleWorkerMessage;
}

// ========== 3D CUBE RENDERING ==========

const CUBIE_SPACING = 50;
const CUBIE_SIZE = 46;
const CUBIE_HALF = CUBIE_SIZE / 2;

const FACE_CONFIGS = {
    up: { transform: `rotateX(90deg) translateZ(${CUBIE_HALF}px)` },
    right: { transform: `rotateY(90deg) translateZ(${CUBIE_HALF}px)` },
    front: { transform: `translateZ(${CUBIE_HALF}px)` },
    down: { transform: `rotateX(-90deg) translateZ(${CUBIE_HALF}px)` },
    left: { transform: `rotateY(-90deg) translateZ(${CUBIE_HALF}px)` },
    back: { transform: `rotateY(180deg) translateZ(${CUBIE_HALF}px)` }
};

const NORMAL_TO_FACE = {
    '0,1,0': 'up',
    '1,0,0': 'right',
    '0,0,1': 'front',
    '0,-1,0': 'down',
    '-1,0,0': 'left',
    '0,0,-1': 'back'
};

const TURN_CONFIG = {
    U: { axis: 'y', layerValue: 1, baseTurns: 3 },
    D: { axis: 'y', layerValue: -1, baseTurns: 1 },
    L: { axis: 'x', layerValue: -1, baseTurns: 1 },
    R: { axis: 'x', layerValue: 1, baseTurns: 3 },
    F: { axis: 'z', layerValue: 1, baseTurns: 3 },
    B: { axis: 'z', layerValue: -1, baseTurns: 1 }
};

function buildCube3D() {
    const scene = document.getElementById('cube-scene');
    scene.innerHTML = '';

    const cube = document.createElement('div');
    cube.id = 'cube-3d';
    cube.className = 'cube-3d';

    const core = document.createElement('div');
    core.className = 'cube-core';
    Object.entries(FACE_CONFIGS).forEach(([faceName, config]) => {
        const face = document.createElement('div');
        face.className = 'cube-core-face';
        face.dataset.face = faceName;
        face.style.transform = config.transform.replace(`${CUBIE_HALF}px`, '44px');
        core.appendChild(face);
    });
    cube.appendChild(core);

    const cubieMap = new Map();

    for (let x = -1; x <= 1; x++) {
        for (let y = -1; y <= 1; y++) {
            for (let z = -1; z <= 1; z++) {
                if (x === 0 && y === 0 && z === 0) continue;

                const cubie = document.createElement('div');
                cubie.className = 'cubie';
                cubie.dataset.x = x;
                cubie.dataset.y = y;
                cubie.dataset.z = z;
                cubie.style.transform = cubieTransform({ x, y, z });

                for (const [faceName, config] of Object.entries(FACE_CONFIGS)) {
                    const face = document.createElement('div');
                    face.className = `cubie-face cubie-face-${faceName}`;
                    face.dataset.face = faceName;
                    face.style.transform = config.transform;
                    cubie.appendChild(face);
                }

                cube.appendChild(cubie);
                cubieMap.set(`${x},${y},${z}`, cubie);
            }
        }
    }

    for (let i = 0; i < 54; i++) {
        const descriptor = getStickerDescriptor(i);
        const cubie = cubieMap.get(`${descriptor.pos.x},${descriptor.pos.y},${descriptor.pos.z}`);
        const faceName = NORMAL_TO_FACE[`${descriptor.normal.x},${descriptor.normal.y},${descriptor.normal.z}`];
        if (!cubie || !faceName) continue;

        const sticker = document.createElement('div');
        sticker.className = 'cubie-sticker';
        sticker.dataset.index = i;
        cubie.querySelector(`.cubie-face[data-face="${faceName}"]`).appendChild(sticker);
    }

    scene.appendChild(cube);
    updateCubeRotation();
}

function renderCube() {
    for (let i = 0; i < 54; i++) {
        const sticker = document.querySelector(`.cubie-sticker[data-index="${i}"]`);
        if (sticker) {
            const color = cubeState[i];
            sticker.style.backgroundColor = COLOR_HEX[color];
            sticker.dataset.color = color;
        }
    }

    // Also update the 2D net
    renderCubeNet();
}

function renderCubeNet() {
    const netFaces = document.querySelectorAll('.net-face');
    netFaces.forEach(face => {
        const faceIdx = parseInt(face.dataset.faceIdx);
        const stickers = face.querySelectorAll('.net-sticker');
        stickers.forEach((sticker, i) => {
            const color = cubeState[faceIdx * 9 + i];
            sticker.style.backgroundColor = COLOR_HEX[color];
        });
    });
}

function updateCubeRotation() {
    const cube = document.getElementById('cube-3d');
    if (cube) {
        cube.style.transform = `rotateX(${rotX + moveAnimationOffset.x}deg) rotateY(${rotY + moveAnimationOffset.y}deg) rotateZ(${rotZ + moveAnimationOffset.z}deg) scale(${moveAnimationOffset.scale})`;
    }
}

function easeInOutCubic(t) {
    return t < 0.5
        ? 4 * t * t * t
        : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function getMoveAnimationProfile(moveIdx) {
    const moveName = MOVE_NAMES[moveIdx];
    const baseFace = moveName[0];
    const direction = moveName.includes("'") ? -1 : 1;
    const magnitude = moveName.endsWith('2') ? 1.3 : 1;

    switch (baseFace) {
        case 'U':
            return { x: -5 * magnitude, y: 13 * direction * magnitude, z: 3 * direction * magnitude };
        case 'D':
            return { x: 5 * magnitude, y: -13 * direction * magnitude, z: 3 * direction * magnitude };
        case 'L':
            return { x: -12 * direction * magnitude, y: -4 * magnitude, z: -4 * direction * magnitude };
        case 'R':
            return { x: 12 * direction * magnitude, y: 4 * magnitude, z: 4 * direction * magnitude };
        case 'F':
            return { x: -7 * direction * magnitude, y: 4 * magnitude, z: -10 * direction * magnitude };
        case 'B':
            return { x: 7 * direction * magnitude, y: -4 * magnitude, z: 10 * direction * magnitude };
        default:
            return { x: 0, y: 0, z: 0 };
    }
}

function cubieTransform(pos) {
    return `translate3d(${pos.x * CUBIE_SPACING}px, ${-pos.y * CUBIE_SPACING}px, ${pos.z * CUBIE_SPACING}px)`;
}

function getStickerDescriptor(index) {
    const face = Math.floor(index / 9);
    const offset = index % 9;
    const row = Math.floor(offset / 3);
    const col = offset % 3;

    switch (face) {
        case 0: return { pos: { x: col - 1, y: 1, z: row - 1 }, normal: { x: 0, y: 1, z: 0 } };
        case 1: return { pos: { x: 1, y: 1 - row, z: 1 - col }, normal: { x: 1, y: 0, z: 0 } };
        case 2: return { pos: { x: col - 1, y: 1 - row, z: 1 }, normal: { x: 0, y: 0, z: 1 } };
        case 3: return { pos: { x: col - 1, y: -1, z: 1 - row }, normal: { x: 0, y: -1, z: 0 } };
        case 4: return { pos: { x: -1, y: 1 - row, z: col - 1 }, normal: { x: -1, y: 0, z: 0 } };
        case 5: return { pos: { x: 1 - col, y: 1 - row, z: -1 }, normal: { x: 0, y: 0, z: -1 } };
        default: return { pos: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } };
    }
}

function getMoveAnimationSpec(moveIdx) {
    const moveName = MOVE_NAMES[moveIdx];
    const baseFace = moveName[0];
    const config = TURN_CONFIG[baseFace];
    const variant = moveName.endsWith('2') ? 2 : (moveName.includes("'") ? 1 : 0);

    let turns;
    if (variant === 0) {
        turns = config.baseTurns;
    } else if (variant === 1) {
        turns = (4 - config.baseTurns) % 4;
    } else {
        turns = 2;
    }

    let degrees = turns * 90;
    if (degrees === 270) degrees = -90;

    return {
        axis: config.axis,
        layerValue: config.layerValue,
        degrees
    };
}

function getLayerStickerIndices(moveIdx) {
    const spec = getMoveAnimationSpec(moveIdx);
    return Array.from({ length: 54 }, (_, index) => index).filter(index => {
        const descriptor = getStickerDescriptor(index);
        return descriptor.pos[spec.axis] === spec.layerValue;
    });
}

function createTurnLayer(moveIdx) {
    const cube = document.getElementById('cube-3d');
    const layer = document.createElement('div');
    layer.className = 'turn-layer';
    const spec = getMoveAnimationSpec(moveIdx);
    const originals = Array.from(document.querySelectorAll('.cubie')).filter(cubie =>
        Number(cubie.dataset[spec.axis]) === spec.layerValue
    );

    originals.forEach(cubie => {
        cubie.classList.add('cubie-hidden');
        const clone = cubie.cloneNode(true);
        clone.classList.add('turn-cubie');
        layer.appendChild(clone);
    });

    cube.appendChild(layer);
    return { layer, originals };
}

function cleanupTurnLayer(turnLayerState) {
    if (!turnLayerState) return;

    turnLayerState.originals.forEach(cubie => {
        cubie.classList.remove('cubie-hidden');
    });

    turnLayerState.layer.remove();
}

function axisTransform(axis, degrees) {
    if (axis === 'x') return `rotateX(${degrees}deg)`;
    if (axis === 'y') return `rotateY(${degrees}deg)`;
    return `rotateZ(${degrees}deg)`;
}

function animateMove(moveIdx, onMidpoint) {
    if (isMoveAnimating) {
        onMidpoint();
        return Promise.resolve();
    }

    isMoveAnimating = true;
    const profile = getMoveAnimationProfile(moveIdx);
    const duration = MOVE_NAMES[moveIdx].endsWith('2') ? 260 : 190;
    let applied = false;
    const start = performance.now();

    return new Promise(resolve => {
        function frame(now) {
            const rawT = Math.min(1, (now - start) / duration);
            const phase = rawT < 0.5 ? rawT / 0.5 : (1 - rawT) / 0.5;
            const eased = easeInOutCubic(Math.max(0, phase));
            moveAnimationOffset.x = profile.x * eased;
            moveAnimationOffset.y = profile.y * eased;
            moveAnimationOffset.z = profile.z * eased;
            moveAnimationOffset.scale = 1 + 0.03 * eased;

            if (!applied && rawT >= 0.5) {
                applied = true;
                onMidpoint();
            }

            updateCubeRotation();

            if (rawT < 1) {
                requestAnimationFrame(frame);
            } else {
                if (!applied) {
                    onMidpoint();
                }
                moveAnimationOffset = { x: 0, y: 0, z: 0, scale: 1 };
                isMoveAnimating = false;
                updateCubeRotation();
                resolve();
            }
        }

        requestAnimationFrame(frame);
    });
}

async function animateAndApplyMove(moveIdx) {
    await animateMove(moveIdx, () => {
        cubeState = applyMove(cubeState, moveIdx);
        renderCube();
        highlightMove(MOVE_NAMES[moveIdx]);
    });
}

// ========== EVENT LISTENERS ==========

function setupEventListeners() {
    // Orbit controls
    const scene = document.getElementById('cube-scene');
    scene.addEventListener('mousedown', e => {
        isDragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragStartRotX = rotX;
        dragStartRotY = rotY;
        scene.style.cursor = 'grabbing';
    });

    document.addEventListener('mousemove', e => {
        if (!isDragging) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        rotY = dragStartRotY + dx * 0.5;
        rotX = dragStartRotX - dy * 0.5;
        rotX = Math.max(-90, Math.min(90, rotX));
        updateCubeRotation();
    });

    document.addEventListener('mouseup', () => {
        isDragging = false;
        const scene = document.getElementById('cube-scene');
        if (scene) scene.style.cursor = 'grab';
    });

    // Touch support
    scene.addEventListener('touchstart', e => {
        if (e.touches.length === 1) {
            isDragging = true;
            dragStartX = e.touches[0].clientX;
            dragStartY = e.touches[0].clientY;
            dragStartRotX = rotX;
            dragStartRotY = rotY;
        }
    }, { passive: true });

    document.addEventListener('touchmove', e => {
        if (!isDragging || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - dragStartX;
        const dy = e.touches[0].clientY - dragStartY;
        rotY = dragStartRotY + dx * 0.5;
        rotX = dragStartRotX - dy * 0.5;
        rotX = Math.max(-90, Math.min(90, rotX));
        updateCubeRotation();
    }, { passive: true });

    document.addEventListener('touchend', () => {
        isDragging = false;
    });

    // Move buttons
    document.querySelectorAll('.move-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (isSolving || isMoveAnimating) return;
            const moveName = btn.dataset.move;
            const moveIdx = MOVE_NAMES.indexOf(moveName);
            if (moveIdx !== -1) {
                await animateAndApplyMove(moveIdx);
            }
        });
    });

    // Control buttons
    document.getElementById('btn-scramble').addEventListener('click', doScramble);
    document.getElementById('btn-solve').addEventListener('click', doSolve);
    document.getElementById('btn-reset').addEventListener('click', doReset);
    document.getElementById('btn-play').addEventListener('click', togglePlay);
    document.getElementById('btn-step').addEventListener('click', stepForward);

    // Scramble depth slider
    const slider = document.getElementById('scramble-depth');
    const depthDisplay = document.getElementById('depth-display');
    slider.addEventListener('input', () => {
        depthDisplay.textContent = slider.value;
    });

    // Camera Mode Tabs
    document.querySelectorAll('.mode-tab').forEach(tab => {
        tab.addEventListener('click', (e) => {
            switchMode(e.target.dataset.mode);
        });
    });

    // Camera Mode Buttons
    document.getElementById('btn-capture-face').addEventListener('click', captureFace);
    document.getElementById('btn-undo-capture').addEventListener('click', undoLastCapture);
    document.getElementById('btn-reset-scan').addEventListener('click', resetScan);

    // Scanned face badge clicks → popover
    document.querySelectorAll('.face-badge').forEach(badge => {
        badge.addEventListener('click', () => {
            const face = badge.dataset.face;
            if (badge.classList.contains('scanned')) {
                openBadgePopover(face);
            }
        });
    });

    // Badge popover buttons
    document.getElementById('btn-popover-edit').addEventListener('click', () => {
        const face = popoverFace;
        closeBadgePopover();
        openFaceEditor(face);
    });
    document.getElementById('btn-popover-retake').addEventListener('click', () => {
        const face = popoverFace;
        closeBadgePopover();
        retakeFace(face);
    });
    document.getElementById('btn-popover-cancel').addEventListener('click', closeBadgePopover);

    // Face editor buttons
    document.getElementById('btn-editor-save').addEventListener('click', saveFaceEdit);
    document.getElementById('btn-editor-cancel').addEventListener('click', closeFaceEditor);

    // Editor palette color selection
    document.querySelectorAll('#face-editor-palette .color-swatch').forEach(sw => {
        sw.addEventListener('click', () => {
            editorSelectedColor = sw.dataset.ecolor;
            document.querySelectorAll('#face-editor-palette .color-swatch').forEach(s => s.classList.remove('active'));
            sw.classList.add('active');
        });
    });

    // Editor cell clicks
    document.querySelectorAll('.editor-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            const idx = parseInt(cell.dataset.ecell);
            if (idx === 4) return; // center is locked
            editorColors[idx] = editorSelectedColor;
            renderEditorGrid();
        });
    });

    // Camera type toggle (front/back)
    const camToggle = document.getElementById('camera-type-toggle');
    if (camToggle) {
        camToggle.addEventListener('change', async () => {
            const isFront = camToggle.checked;
            document.getElementById('camera-type-text').textContent =
                isFront ? '📱 Front Camera (mirrored)' : '📷 Back Camera';
            try {
                await fetch(`${API_BASE_URL}/api/camera_type`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ front: isFront })
                });
            } catch (e) {
                console.warn('Could not update camera type on server:', e);
            }
        });
    }

    // Manual Input listeners
    setupManualInput();
}

// ========== MODE SWITCH ==========
async function solveWithAPI(state) {
    try {
        const response = await fetch(`${API_BASE_URL}/solve?cube=${encodeURIComponent(state)}`);
        const data = await response.json();

        if (!response.ok) {
            return {
                ok: false,
                error: data.error || `HTTP ${response.status}`,
                validationErrors: data.validationErrors || []
            };
        }

        if (!data.solution) {
            return {
                ok: false,
                error: 'Solver returned no solution.',
                validationErrors: data.validationErrors || []
            };
        }

        return {
            ok: true,
            moves: data.solution.trim().split(/\s+/).filter(Boolean),
            source: data.source || 'Kociemba API'
        };
    } catch (err) {
        console.error('API Error:', err);
        return {
            ok: false,
            error: err.message || 'Network error',
            validationErrors: []
        };
    }
}

function summarizeIssues(issues, limit = 2) {
    if (!issues || issues.length === 0) return '';
    const summary = issues.slice(0, limit).join(' ');
    return issues.length > limit ? `${summary} (+${issues.length - limit} more)` : summary;
}

function startSolveUI(label) {
    clearSolution();
    stopPlayback();
    isSolving = true;
    document.getElementById('btn-solve').disabled = true;
    document.getElementById('btn-solve').textContent = label;
    document.getElementById('loader').classList.add('active');
}

function finishSolveUI() {
    isSolving = false;
    document.getElementById('btn-solve').disabled = false;
    document.getElementById('btn-solve').textContent = '🧠 Solve';
    document.getElementById('loader').classList.remove('active');
}

function normalizeMoveIndices(solution) {
    if (!Array.isArray(solution)) return null;

    if (solution.every(move => typeof move === 'number')) {
        return solution.slice();
    }

    const moveIndices = solution.map(move => MOVE_NAMES.indexOf(move));
    if (moveIndices.some(move => move === -1)) {
        return null;
    }

    return moveIndices;
}

function applySolvedResult(solution, nodesExplored, time, sourceLabel) {
    const moveIndices = normalizeMoveIndices(solution);
    if (!moveIndices) {
        updateStatus(`⚠️ ${sourceLabel} returned an unsupported move sequence.`);
        return false;
    }

    solutionMoves = moveIndices;
    solutionIndex = 0;
    preSolveState = cubeState.slice();

    displaySolution({
        solution: moveIndices,
        nodesExplored: nodesExplored || 0,
        time: time || 0
    });

    if (moveIndices.length === 0) {
        updateStatus(`✅ Cube is already solved. (${sourceLabel})`);
    } else {
        updateStatus(`🎉 Solved in ${moveIndices.length} moves via ${sourceLabel}.`);
    }

    return true;
}

function solveWithWorker(state, maxDepth = 25) {
    return new Promise(resolve => {
        pendingLocalSolve = { resolve };
        worker.postMessage({
            type: 'solve',
            state: state.slice(),
            maxDepth
        });
    });
}

function switchMode(mode) {
    // Hide all viewports
    document.getElementById('virtual-viewport').style.display = 'none';
    document.getElementById('virtual-move-display').style.display = 'none';
    document.getElementById('virtual-moves').style.display = 'none';
    document.getElementById('camera-viewport').style.display = 'none';
    document.getElementById('manual-viewport').style.display = 'none';

    // Deactivate all tabs
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.remove('active'));

    if (mode === 'virtual') {
        isCameraMode = false;
        document.getElementById('virtual-viewport').style.display = 'flex';
        document.getElementById('virtual-move-display').style.display = 'block';
        document.getElementById('virtual-moves').style.display = 'grid';
        document.querySelector('[data-mode="virtual"]').classList.add('active');

        // Stop camera feed
        stopCameraFeed();

    } else if (mode === 'camera') {
        isCameraMode = true;
        document.getElementById('camera-viewport').style.display = 'flex';
        document.querySelector('[data-mode="camera"]').classList.add('active');

        // Start camera feed
        document.getElementById('video-feed').src = `${API_BASE_URL}/video_feed?` + new Date().getTime();

        // Start fresh scan
        if (currentScanIndex === 0) {
            document.querySelector('.face-badge[data-face="U"]').classList.add('active');
        }
        updateScanInstructions();

    } else if (mode === 'manual') {
        isCameraMode = false;
        document.getElementById('manual-viewport').style.display = 'flex';
        document.querySelector('[data-mode="manual"]').classList.add('active');

        // Stop camera feed
        stopCameraFeed();

        // Render the manual grid
        renderManualGrid();
    }
}

async function stopCameraFeed() {
    const videoFeed = document.getElementById('video-feed');
    if (videoFeed) {
        videoFeed.src = '';
    }

    try {
        await fetch(`${API_BASE_URL}/api/camera/stop`, { method: 'POST' });
    } catch (error) {
        console.warn('Could not stop camera on server:', error);
    }
}

// ========== CAMERA WORKFLOW ==========

function updateScanInstructions() {
    const dirGuide = document.getElementById('direction-guide');

    if (currentScanIndex >= SCAN_ORDER.length) {
        document.getElementById('scan-instructions').innerHTML = '<span style="color:var(--success)">All faces scanned! Ready to solve. 🎉</span>';
        document.getElementById('btn-capture-face').disabled = true;
        if (dirGuide) dirGuide.style.display = 'none';
        return;
    }

    const face = SCAN_ORDER[currentScanIndex];
    let instructionHtml = '';

    if (face === 'U') {
        instructionHtml = `Show <span class="highlight-face">WHITE</span> Face (Make sure GREEN points DOWN)`;
    } else {
        const colorNames = { U: 'White', R: 'Red', F: 'Green', D: 'Yellow', L: 'Orange', B: 'Blue' };
        const centerColor = colorNames[face] || '';
        instructionHtml = `Show <span class="highlight-face">${face}</span> Face (${centerColor} Centered)`;
    }

    document.getElementById('scan-instructions').innerHTML = instructionHtml;

    // Show direction guide if we have a previous face 
    if (dirGuide) {
        const prevIndex = currentScanIndex - 1;
        if (prevIndex >= 0 && ROTATION_GUIDE[prevIndex]) {
            const guide = ROTATION_GUIDE[prevIndex];
            dirGuide.style.display = 'flex';
            dirGuide.className = `direction-guide ${guide.cssClass}`;
            dirGuide.innerHTML = `
                <div class="dir-arrow">${guide.arrow}</div>
                <div class="dir-text">${guide.text}</div>
            `;
            // Re-trigger animation
            dirGuide.classList.remove('animate');
            void dirGuide.offsetWidth;
            dirGuide.classList.add('animate');
        } else {
            dirGuide.style.display = 'none';
        }
    }
}

async function captureFace() {
    if (currentScanIndex >= SCAN_ORDER.length || isCapturingFace) return;

    const face = SCAN_ORDER[currentScanIndex];
    isCapturingFace = true;
    document.getElementById('btn-capture-face').disabled = true;
    document.getElementById('btn-capture-face').textContent = '⏳ Capturing...';

    try {
        const response = await fetch(`${API_BASE_URL}/api/capture/${face}`, {
            method: 'POST'
        });

        if (!response.ok) throw new Error('Failed to capture');

        const data = await response.json();
        if (data.success) {
            const capturedColors = data.colors.slice();
            capturedColors[4] = FACE_TO_COLOR[face];
            scannedFacesData[face] = capturedColors;

            // Mark UI badge as scanned
            const badge = document.querySelector(`.face-badge[data-face="${face}"]`);
            badge.classList.remove('active');
            badge.classList.add('scanned');

            currentScanIndex++;
            updateScanInstructions();
            updateUndoButton();

            // Highlight next badge
            if (currentScanIndex < SCAN_ORDER.length) {
                document.querySelector(`.face-badge[data-face="${SCAN_ORDER[currentScanIndex]}"]`).classList.add('active');
            } else {
                // All done! Build the state
                compileScannedState();
            }
        }
    } catch (err) {
        console.error(err);
        updateStatus("⚠️ Couldn't reach Vision Server. Is it running on port 5000?");
    } finally {
        isCapturingFace = false;
        if (currentScanIndex < SCAN_ORDER.length) {
            document.getElementById('btn-capture-face').disabled = false;
            document.getElementById('btn-capture-face').textContent = '📸 Capture Face';
        }
    }
}

// ── Undo Last Capture ────────────────────────────────────────────────────────
async function undoLastCapture() {
    if (currentScanIndex === 0) return;

    const prevIndex   = currentScanIndex - 1;
    const prevFace    = SCAN_ORDER[prevIndex];

    // Clear on server
    try {
        await fetch(`${API_BASE_URL}/api/undo`, { method: 'POST' });
    } catch (e) {
        console.warn('Could not undo on server, proceeding locally.');
    }

    // Clear locally
    scannedFacesData[prevFace] = null;
    currentScanIndex = prevIndex;

    // Restore badges
    const undoBadge = document.querySelector(`.face-badge[data-face="${prevFace}"]`);
    undoBadge.classList.remove('scanned');
    undoBadge.classList.add('active');

    // Re-enable capture and clear "all done" state
    document.getElementById('btn-capture-face').disabled = false;
    document.getElementById('btn-capture-face').textContent = '📸 Capture Face';

    updateUndoButton();
    updateScanInstructions();
    updateStatus(`↩ Undone — re-scanning ${prevFace} face.`);
}

function updateUndoButton() {
    document.getElementById('btn-undo-capture').disabled = (currentScanIndex === 0);
}

// ── Badge Popover ─────────────────────────────────────────────────────────────
const FACE_COLOR_NAMES = { U:'White', R:'Red', F:'Green', D:'Yellow', L:'Orange', B:'Blue' };

function openBadgePopover(face) {
    popoverFace = face;
    const label = document.getElementById('badge-popover-label');
    label.textContent = `${face} face  ·  ${FACE_COLOR_NAMES[face] || ''}`;
    document.getElementById('badge-popover').style.display = 'flex';
    document.getElementById('face-editor-panel').style.display = 'none';
}

function closeBadgePopover() {
    popoverFace = null;
    document.getElementById('badge-popover').style.display = 'none';
}

// ── Retake a Specific Face ────────────────────────────────────────────────────
// Clears that face + all faces captured after it, sets index back to that face.
async function retakeFace(face) {
    const faceIndex = SCAN_ORDER.indexOf(face);
    if (faceIndex === -1) return;

    // Tell server to retake (reset scan_index to faceIndex)
    try {
        await fetch(`${API_BASE_URL}/api/retake/${face}`, { method: 'POST' });
    } catch (e) {
        console.warn('Could not retake on server, proceeding locally.');
    }

    // Clear all faces from faceIndex onward
    for (let i = faceIndex; i < SCAN_ORDER.length; i++) {
        const f = SCAN_ORDER[i];
        scannedFacesData[f] = null;
        const b = document.querySelector(`.face-badge[data-face="${f}"]`);
        b.classList.remove('scanned', 'active');
    }
    // Mark the target as active (current)
    document.querySelector(`.face-badge[data-face="${face}"]`).classList.add('active');

    currentScanIndex = faceIndex;

    document.getElementById('btn-capture-face').disabled = false;
    document.getElementById('btn-capture-face').textContent = '📸 Capture Face';

    updateUndoButton();
    updateScanInstructions();
    closeBadgePopover();
    updateStatus(`📸 Ready to retake ${face} face (${FACE_COLOR_NAMES[face]}). Faces after it were also cleared.`);
}

// ── Inline Face Editor ────────────────────────────────────────────────────────
function openFaceEditor(face) {
    editorFace   = face;
    editorColors = (scannedFacesData[face] || new Array(9).fill('W')).slice();
    editorColors[4] = FACE_TO_COLOR[face];
    editorSelectedColor = 'W';

    // Reset palette selection
    document.querySelectorAll('#face-editor-palette .color-swatch').forEach(s => s.classList.remove('active'));
    document.querySelector('#face-editor-palette .color-swatch[data-ecolor="W"]').classList.add('active');

    document.getElementById('face-editor-title').textContent = `✏️ Editing ${face} Face  (${FACE_COLOR_NAMES[face]})`;
    document.getElementById('face-editor-panel').style.display = 'flex';
    closeBadgePopover();

    renderEditorGrid();
}

function renderEditorGrid() {
    document.querySelectorAll('.editor-cell').forEach(cell => {
        const idx = parseInt(cell.dataset.ecell);
        const color = editorColors[idx];
        cell.style.backgroundColor = COLOR_HEX[color] || '#333';

        if (idx === 4) {
            cell.classList.add('center-locked');
        } else {
            cell.classList.remove('center-locked');
        }
    });
}

function saveFaceEdit() {
    if (!editorFace) return;
    editorColors[4] = FACE_TO_COLOR[editorFace];
    scannedFacesData[editorFace] = editorColors.slice();
    updateStatus(`✅ ${editorFace} face updated manually.`);
    closeFaceEditor();
}

function closeFaceEditor() {
    editorFace = null;
    editorColors = [];
    document.getElementById('face-editor-panel').style.display = 'none';
}

async function resetScan() {
    try {
        await fetch(`${API_BASE_URL}/api/reset`, { method: 'POST' });
    } catch (e) {
        console.warn("Could not reset Python server state, proceeding anyway.");
    }

    currentScanIndex = 0;
    for (const f of SCAN_ORDER) scannedFacesData[f] = null;

    document.querySelectorAll('.face-badge').forEach(b => {
        b.classList.remove('scanned');
        b.classList.remove('active');
    });
    document.querySelector('.face-badge[data-face="U"]').classList.add('active');

    document.getElementById('btn-capture-face').disabled = false;
    document.getElementById('btn-capture-face').textContent = '📸 Capture Face';

    closeBadgePopover();
    closeFaceEditor();
    updateUndoButton();
    updateScanInstructions();
    updateStatus("🔄 Scan reset. Show the White Center face.");
}

function compileScannedState() {
    const newState = new Array(54);

    const faceOrdering = [
        { name: 'U', start: 0 },
        { name: 'R', start: 9 },
        { name: 'F', start: 18 },
        { name: 'D', start: 27 },
        { name: 'L', start: 36 },
        { name: 'B', start: 45 }
    ];

    for (const mapping of faceOrdering) {
        const colors = (scannedFacesData[mapping.name] || new Array(9).fill(FACE_TO_COLOR[mapping.name])).slice();
        colors[4] = FACE_TO_COLOR[mapping.name];
        for (let i = 0; i < 9; i++) {
            newState[mapping.start + i] = colors[i];
        }
    }

    cubeState = newState;
    renderCube();
    scrambleMoves = [];
    updateStats();
    stopCameraFeed();
    const validation = validateCubeState(cubeState);
    if (validation.isValid) {
        updateStatus('✅ Cube scanned and validated. Kociemba is ready.');
    } else {
        updateStatus(`⚠️ Scan loaded, but it looks inconsistent: ${summarizeIssues(validation.errors)} Local fallback will be used if needed.`);
    }

    // Switch back to virtual mode to show the assembled cube
    switchMode('virtual');
}

// ========== MANUAL INPUT ==========

function setupManualInput() {
    // Color palette clicks
    document.querySelectorAll('.color-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            selectedColor = swatch.dataset.color;
            document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
            swatch.classList.add('active');
        });
    });

    // Manual grid cell clicks
    document.querySelectorAll('.manual-cell').forEach(cell => {
        cell.addEventListener('click', () => {
            const cellIdx = parseInt(cell.dataset.cell);
            if (cellIdx === 4) return;
            const stateIdx = manualFaceIdx * 9 + cellIdx;
            manualState[stateIdx] = selectedColor;
            renderManualGrid();
            updateManualValidation();
        });
    });

    // Face navigation
    document.getElementById('btn-prev-face').addEventListener('click', () => {
        manualFaceIdx = (manualFaceIdx + 5) % 6; // wrap backward
        renderManualGrid();
        updateFaceNavLabel();
    });

    document.getElementById('btn-next-face').addEventListener('click', () => {
        manualFaceIdx = (manualFaceIdx + 1) % 6;
        renderManualGrid();
        updateFaceNavLabel();
    });

    // Face dots (direct click)
    document.querySelectorAll('.face-dot').forEach(dot => {
        dot.addEventListener('click', () => {
            manualFaceIdx = parseInt(dot.dataset.fidx);
            renderManualGrid();
            updateFaceNavLabel();
        });
    });

    // Apply button
    document.getElementById('btn-apply-manual').addEventListener('click', applyManualState);
}

function renderManualGrid() {
    const cells = document.querySelectorAll('.manual-cell');
    cells.forEach(cell => {
        const cellIdx = parseInt(cell.dataset.cell);
        const stateIdx = manualFaceIdx * 9 + cellIdx;
        const color = manualState[stateIdx];
        cell.style.backgroundColor = COLOR_HEX[color] || '#333';
        if (cellIdx === 4) {
            cell.classList.add('center-locked');
        } else {
            cell.classList.remove('center-locked');
        }
    });

    // Update face dots
    document.querySelectorAll('.face-dot').forEach(dot => {
        const fidx = parseInt(dot.dataset.fidx);
        dot.classList.remove('active', 'filled');
        if (fidx === manualFaceIdx) {
            dot.classList.add('active');
        }
        // Check if face has been touched (not all same as default)
        const isFilled = checkFaceTouched(fidx);
        if (isFilled) {
            dot.classList.add('filled');
        }
    });

    updateFaceNavLabel();
    updateManualValidation();
}

function checkFaceTouched(faceIdx) {
    // A face is "touched" if any sticker differs from the solved default
    const solvedColor = COLORS[faceIdx];
    for (let i = 0; i < 9; i++) {
        if (manualState[faceIdx * 9 + i] !== solvedColor) {
            return true;
        }
    }
    return false;
}

function updateFaceNavLabel() {
    const info = FACE_INFO[manualFaceIdx];
    document.getElementById('face-nav-name').textContent = `${info.name} (${info.color})`;
    document.getElementById('face-nav-icon').textContent = info.icon;
}

function updateManualValidation() {
    const msgEl = document.getElementById('validation-msg');
    const validation = validateCubeState(manualState);

    if (validation.isValid) {
        msgEl.className = 'validation-msg ok';
        msgEl.textContent = '✅ Color counts and cube physics are valid. Ready to apply.';
        return;
    }

    const countErrors = validation.errors.filter(error => error.includes('exactly 9 times'));
    if (countErrors.length > 0) {
        msgEl.className = 'validation-msg error';
        msgEl.textContent = `⚠ Color count: ${countErrors.join(' ')}`;
    } else {
        msgEl.className = 'validation-msg error';
        msgEl.textContent = `⚠ Physical validation: ${summarizeIssues(validation.errors, 1)}`;
    }
}

function applyManualState() {
    const validation = validateCubeState(manualState);
    const blockingErrors = validation.errors.filter(error =>
        error.includes('exactly 9 times') ||
        error.includes('Center mapping')
    );

    if (blockingErrors.length > 0) {
        updateStatus(`⚠️ Invalid cube: ${summarizeIssues(blockingErrors)} Fix the stickers and try again.`);
        return;
    }

    // Apply the manual state
    cubeState = manualState.slice();
    scrambleMoves = [];
    renderCube();
    updateStats();

    if (validation.isValid) {
        updateStatus('✅ Manual cube state loaded and validated. Kociemba is ready.');
    } else {
        updateStatus(`⚠️ Manual state loaded, but it is physically inconsistent: ${summarizeIssues(validation.errors)} Local fallback will be used if needed.`);
    }

    // Switch to virtual mode
    switchMode('virtual');
}

// ========== ACTIONS ==========

async function doSolve() {
    if (isSolving) return;

    const validation = validateCubeState(cubeState);
    const blockingErrors = validation.errors.filter(error =>
        error.includes('exactly 9 times') ||
        error.includes('Center mapping') ||
        error.includes('54 stickers') ||
        error.includes('invalid color') ||
        error.includes('does not match any center')
    );

    if (blockingErrors.length > 0) {
        updateStatus(`⚠️ Fix the cube state before solving: ${summarizeIssues(blockingErrors)}.`);
        return;
    }

    let apiFailureMessage = '';

    startSolveUI('⏳ Solving...');
    preSolveState = cubeState.slice();

    try {
        if (validation.isValid) {
            updateStatus('⚡ Valid cube detected. Trying the Kociemba API first...');
            const apiResult = await solveWithAPI(validation.facelets);

            if (apiResult.ok && applySolvedResult(apiResult.moves, 0, 0, apiResult.source)) {
                return;
            }

            apiFailureMessage = apiResult.validationErrors.length > 0
                ? summarizeIssues(apiResult.validationErrors)
                : apiResult.error;
            updateStatus(`⚠️ API unavailable or rejected the solve: ${apiFailureMessage}. Falling back to local IDA*...`);
        } else {
            updateStatus(`⚠️ Cube is not Kociemba-safe: ${summarizeIssues(validation.errors)} Trying local IDA* fallback...`);
        }

        const localResult = await solveWithWorker(cubeState, 25);

        if (localResult && localResult.type === 'solution') {
            applySolvedResult(localResult.solution, localResult.nodesExplored, localResult.time, 'local IDA* fallback');
            return;
        }

        if (localResult && localResult.type === 'cancelled') {
            return;
        }

        if (!validation.isValid) {
            updateStatus(`⚠️ No solution found. The cube state is physically inconsistent: ${summarizeIssues(validation.errors)}.`);
        } else {
            const suffix = apiFailureMessage ? ` API issue: ${apiFailureMessage}.` : '';
            updateStatus(`😕 Local fallback could not solve this cube.${suffix}`);
        }
    } finally {
        finishSolveUI();
    }
}
function getCurrentCubeState() {
    // 🔥 Try this first (most common case in your project)
    if (typeof cube !== "undefined" && cube.toString) {
        return cube.toString();
    }

    // fallback (if you use array state)
    if (typeof cubeState !== "undefined") {
        return cubeState.join('');
    }

    console.error("❌ Cube state not found");
    return null;
}
function doScramble() {
    const depth = parseInt(document.getElementById('scramble-depth').value);

    scrambleMoves = [];
    cubeState = createSolvedCube();

    for (let i = 0; i < depth; i++) {
        const moveIdx = Math.floor(Math.random() * 18);
        cubeState = applyMove(cubeState, moveIdx);
        scrambleMoves.push(moveIdx);
    }

    renderCube();
    clearSolution();
    updateStats();

    document.getElementById('scramble-sequence').textContent =
        scrambleMoves.map(m => MOVE_NAMES[m]).join(' ');

    updateStatus(`🔀 Scrambled with ${depth} moves`);
}
function cancelSolve() {
    if (solveTimeoutId) {
        clearTimeout(solveTimeoutId);
        solveTimeoutId = null;
    }
    // Terminate the stuck worker and create a fresh one
    if (worker) {
        worker.terminate();
    }
    initWorker();
    if (pendingLocalSolve) {
        pendingLocalSolve.resolve({ type: 'cancelled' });
    }
    pendingLocalSolve = null;

    isSolving = false;
    document.getElementById('btn-solve').disabled = false;
    document.getElementById('btn-solve').textContent = '🧠 Solve';
    document.getElementById('loader').classList.remove('active');
    updateStatus('🛑 Solve cancelled. Try again!');
}

function handleWorkerMessage(e) {
    const data = e.data;

    if (data.type === 'progress') {
        updateStatus(`🔍 Searching... Bound: ${data.currentBound} | Nodes: ${data.nodesExplored.toLocaleString()} | ${(data.elapsed / 1000).toFixed(1)}s`);
    } else if (data.type === 'newBound') {
        updateStatus(`🔍 Trying bound ${data.bound}... Nodes: ${data.nodesExplored.toLocaleString()}`);
    } else if ((data.type === 'solution' || data.type === 'noSolution') && pendingLocalSolve) {
        if (solveTimeoutId) { clearTimeout(solveTimeoutId); solveTimeoutId = null; }
        pendingLocalSolve.resolve(data);
        pendingLocalSolve = null;
    }
}

function doReset() {
    // If solving, cancel it first
    if (isSolving) {
        cancelSolve();
    }
    stopPlayback();
    clearSolution();
    cubeState = createSolvedCube();
    manualState = createSolvedCube();
    preSolveState = null;
    renderCube();
    updateStatus('↺ Cube reset. Ready for a new challenge! ✨');
    updateStats();
    document.getElementById('scramble-sequence').textContent = '';

    // Also reset manual view if visible
    if (document.getElementById('manual-viewport').style.display !== 'none') {
        renderManualGrid();
    }
}

function displaySolution(data) {
    const container = document.getElementById('solution-moves');
    container.innerHTML = '';

    data.solution.forEach((moveIdx, i) => {
        const chip = document.createElement('span');
        chip.className = 'move-chip';
        chip.textContent = MOVE_NAMES[moveIdx];
        chip.dataset.stepIndex = i;
        chip.addEventListener('click', () => jumpToStep(i));
        container.appendChild(chip);
    });

    // Update stats
    document.getElementById('stat-moves').textContent = data.solution.length;
    document.getElementById('stat-nodes').textContent = data.nodesExplored.toLocaleString();
    document.getElementById('stat-time').textContent = (data.time / 1000).toFixed(2) + 's';

    document.getElementById('solution-panel').classList.add('has-solution');
}

function clearSolution() {
    solutionMoves = [];
    solutionIndex = 0;
    document.getElementById('solution-moves').innerHTML = '<span class="placeholder-text">Hit Scramble, then Solve — magic happens here ✨</span>';
    document.getElementById('solution-panel').classList.remove('has-solution');
    document.getElementById('stat-moves').textContent = '-';
    document.getElementById('stat-nodes').textContent = '-';
    document.getElementById('stat-time').textContent = '-';
}

// ========== PLAYBACK ==========

function togglePlay() {
    if (solutionMoves.length === 0 || isMoveAnimating) return;

    if (isPlaying) {
        stopPlayback();
    } else {
        // If at end, restart from beginning with pre-solve state
        if (solutionIndex >= solutionMoves.length) {
            rewindToStart();
        }
        startPlayback();
    }
}

function startPlayback() {
    isPlaying = true;
    document.getElementById('btn-play').textContent = '⏸ Pause';
    document.getElementById('btn-play').classList.add('playing');
    runPlaybackStep();
}

function stopPlayback() {
    isPlaying = false;
    if (playInterval) {
        clearTimeout(playInterval);
        playInterval = null;
    }
    document.getElementById('btn-play').textContent = '▶ Play';
    document.getElementById('btn-play').classList.remove('playing');
}

function runPlaybackStep() {
    if (!isPlaying) return;

    if (solutionIndex >= solutionMoves.length) {
        stopPlayback();
        updateStatus('🎉 Solution complete! Cube is solved.');
        triggerCelebration();
        return;
    }

    stepForward().then(() => {
        if (!isPlaying) return;
        playInterval = setTimeout(() => runPlaybackStep(), 120);
    });
}

async function stepForward() {
    if (solutionMoves.length === 0 || solutionIndex >= solutionMoves.length || isMoveAnimating) return;

    const moveIdx = solutionMoves[solutionIndex];
    await animateAndApplyMove(moveIdx);

    // Highlight current step
    document.querySelectorAll('.move-chip').forEach(c => c.classList.remove('active', 'done'));
    document.querySelectorAll('.move-chip').forEach((c, i) => {
        if (i < solutionIndex) c.classList.add('done');
        if (i === solutionIndex) c.classList.add('active');
    });
    solutionIndex++;

    updateStatus(`▶ Step ${solutionIndex}/${solutionMoves.length}: ${MOVE_NAMES[moveIdx]}`);

    // Check if solved after this step
    if (solutionIndex >= solutionMoves.length && isSolved(cubeState)) {
        triggerCelebration();
    }
}

function jumpToStep(targetIndex) {
    if (isSolving) return;
    stopPlayback();

    // Rebuild state from pre-solve position up to target step
    rewindToStart();
    for (let i = 0; i <= targetIndex; i++) {
        cubeState = applyMove(cubeState, solutionMoves[i]);
    }
    solutionIndex = targetIndex + 1;
    renderCube();

    // Update chip highlights
    document.querySelectorAll('.move-chip').forEach((c, i) => {
        c.classList.remove('active', 'done');
        if (i < solutionIndex) c.classList.add('done');
        if (i === targetIndex) c.classList.add('active');
    });
}

function rewindToStart() {
    // Use the stored pre-solve state if available (works for camera/manual inputs too)
    if (preSolveState) {
        cubeState = preSolveState.slice();
    } else {
        // Fallback: reconstruct from scramble moves
        cubeState = createSolvedCube();
        for (const m of scrambleMoves) {
            cubeState = applyMove(cubeState, m);
        }
    }
    solutionIndex = 0;
    renderCube();
}

// ========== CELEBRATION ==========

function triggerCelebration() {
    const overlay = document.getElementById('celebration-overlay');
    const container = document.getElementById('confetti-container');
    container.innerHTML = '';
    overlay.classList.add('active');

    const colors = ['#f87171', '#fbbf24', '#4ade80', '#60a5fa', '#c084fc', '#fb923c', '#f472b6'];

    for (let i = 0; i < 60; i++) {
        const piece = document.createElement('div');
        piece.className = 'confetti-piece';
        piece.style.left = Math.random() * 100 + '%';
        piece.style.top = '-10px';
        piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
        piece.style.animationDelay = Math.random() * 1.2 + 's';
        piece.style.animationDuration = (1.5 + Math.random() * 1.5) + 's';
        piece.style.width = (6 + Math.random() * 8) + 'px';
        piece.style.height = (6 + Math.random() * 8) + 'px';
        piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
        container.appendChild(piece);
    }

    setTimeout(() => {
        overlay.classList.remove('active');
        container.innerHTML = '';
    }, 3500);
}

// ========== UI HELPERS ==========

function updateStatus(msg) {
    document.getElementById('status-text').textContent = msg;
}

function updateStats() {
    const solved = isSolved(cubeState);
    document.getElementById('cube-status-indicator').className =
        'status-dot ' + (solved ? 'solved' : 'scrambled');
    document.getElementById('cube-status-text').textContent =
        solved ? 'Solved ✨' : 'Scrambled';
}

function highlightMove(moveName) {
    const display = document.getElementById('current-move-display');
    display.textContent = moveName;
    display.classList.remove('flash');
    void display.offsetWidth; // force reflow
    display.classList.add('flash');
    updateStats();
}
