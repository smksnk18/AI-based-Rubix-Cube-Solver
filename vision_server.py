from flask import Flask, Response, jsonify, request, send_from_directory
from flask_cors import CORS
import cv2
import numpy as np
try:
    import kociemba
except ImportError:
    kociemba = None

app = Flask(__name__)
CORS(app)  # Allow cross-origin requests from the local web frontend

VALID_FACELETS = set('URFDLB')

# Global webcam object
cap = None

def get_camera():
    global cap
    # Re-open if never opened or if camera has gone bad
    if cap is None or not cap.isOpened():
        if cap is not None:
            cap.release()
        cap = cv2.VideoCapture(0)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    return cap

def release_camera():
    global cap
    if cap is not None:
        cap.release()
        cap = None

def validate_kociemba_cube(cube):
    errors = []

    if not cube:
        errors.append('No cube provided.')
        return errors

    if len(cube) != 54:
        errors.append('Cube must contain exactly 54 facelets.')
        return errors

    invalid_chars = sorted({char for char in cube if char not in VALID_FACELETS})
    if invalid_chars:
        errors.append(f'Cube contains invalid face letters: {", ".join(invalid_chars)}.')

    for face in 'URFDLB':
        count = cube.count(face)
        if count != 9:
            errors.append(f'Face letter {face} must appear exactly 9 times (found {count}).')

    return errors

def read_frame_with_retry(retries=3):
    """Try to read a frame, reconnecting camera on failure."""
    global cap
    for attempt in range(retries):
        camera = get_camera()
        success, frame = camera.read()
        if success:
            return True, frame
        # Camera read failed — release and try to reconnect
        release_camera()
        import time
        time.sleep(0.2)
    return False, None

def sample_face_colors(frame):
    h, w, _ = frame.shape
    rects = get_drawing_coords(w, h)
    colors = []

    for (x1, y1, x2, y2) in rects:
        cx = (x1 + x2) // 2
        cy = (y1 + y2) // 2
        roi = frame[max(0, cy-8):cy+8, max(0, cx-8):cx+8]

        hsv_roi = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
        avg_h = np.median(hsv_roi[:, :, 0])
        avg_s = np.median(hsv_roi[:, :, 1])
        avg_v = np.median(hsv_roi[:, :, 2])

        colors.append(hsv_to_cube_color(avg_h, avg_s, avg_v))

    if is_front_camera:
        colors = [
            colors[2], colors[1], colors[0],
            colors[5], colors[4], colors[3],
            colors[8], colors[7], colors[6]
        ]

    return colors

# Store captured face colors
scanned_faces = {
    'U': None,
    'R': None,
    'F': None,
    'D': None,
    'L': None,
    'B': None
}

# Track which face we're currently scanning (synced from frontend)
current_scan_index = 0

# Camera type: True = front camera (mirrored), False = back camera
is_front_camera = True

# Direction guidance for each transition
ROTATION_GUIDE = {
    0: {'arrow': 'FLIP', 'text': 'Flip UP twice -> Show Yellow (D)'},
    1: {'arrow': 'DOWN', 'text': 'Tilt DOWN once -> Show Green (F)'},
    2: {'arrow': 'LEFT', 'text': 'Rotate LEFT -> Show Red (R)'},
    3: {'arrow': 'LEFT', 'text': 'Rotate LEFT -> Show Blue (B)'},
    4: {'arrow': 'LEFT', 'text': 'Rotate LEFT -> Show Orange (L)'}
}

# The 9 region coords for a 3x3 face
# We'll calculate these relative to the center of the frame
SQUARE_SIZE = 50
GAP = 15
TOTAL_SIZE = (SQUARE_SIZE * 3) + (GAP * 2)

def get_drawing_coords(frame_width, frame_height):
    center_x, center_y = frame_width // 2, frame_height // 2
    
    start_x = center_x - (TOTAL_SIZE // 2)
    start_y = center_y - (TOTAL_SIZE // 2)
    
    rects = []
    for row in range(3):
        for col in range(3):
            x1 = start_x + col * (SQUARE_SIZE + GAP)
            y1 = start_y + row * (SQUARE_SIZE + GAP)
            x2 = x1 + SQUARE_SIZE
            y2 = y1 + SQUARE_SIZE
            rects.append((x1, y1, x2, y2))
            
    return rects

# BGR colors for drawing on the camera feed
COLOR_BGR = {
    'W': (255, 255, 255),  # White
    'Y': (0, 220, 255),    # Yellow
    'R': (0, 30, 200),     # Red
    'O': (0, 128, 255),    # Orange
    'G': (0, 180, 0),      # Green
    'B': (200, 80, 0),     # Blue
}

COLOR_NAME = {
    'W': 'WHITE', 'Y': 'YELLOW', 'R': 'RED',
    'O': 'ORANGE', 'G': 'GREEN', 'B': 'BLUE'
}

# For each scan step, define what color is at TOP, BOTTOM, LEFT, RIGHT edges
# Scan order: U(0), D(1), F(2), R(3), B(4), L(5)
# When looking at face with correct orientation:
EDGE_COLORS = {
    0: {'top': 'B', 'bottom': 'G', 'left': 'O', 'right': 'R'},   # U (White): Blue up, Green down, Orange left, Red right
    1: {'top': 'G', 'bottom': 'B', 'left': 'O', 'right': 'R'},   # D (Yellow): Green up, Blue down, Orange left, Red right
    2: {'top': 'W', 'bottom': 'Y', 'left': 'O', 'right': 'R'},   # F (Green): White up, Yellow down, Orange left, Red right
    3: {'top': 'W', 'bottom': 'Y', 'left': 'G', 'right': 'B'},   # R (Red):   White up, Yellow down, Green left, Blue right
    4: {'top': 'W', 'bottom': 'Y', 'left': 'R', 'right': 'O'},   # B (Blue):  White up, Yellow down, Red left, Orange right
    5: {'top': 'W', 'bottom': 'Y', 'left': 'B', 'right': 'G'},   # L (Orange): White up, Yellow down, Blue left, Green right
}

def hsv_to_cube_color(h, s, v):
    """
    Improved heuristic mapper from HSV to Rubik's cube colors.
    OpenCV HSV ranges: H: 0-179, S: 0-255, V: 0-255
    """
    # --- White: high brightness, very low saturation ---
    if s < 55 and v > 160:
        return 'W'

    # --- Black / very dark: ignore or treat as unknown ---
    if v < 50:
        return 'W'  # fallback

    # --- Yellow: distinctive hue, high saturation ---
    if 22 <= h <= 38 and s > 120:
        return 'Y'

    # --- Orange: between red and yellow ---
    if 8 <= h <= 21 and s > 100:
        return 'O'

    # --- Red: wraps at 0/179. Two ranges ---
    if (h <= 7 or h >= 168) and s > 100:
        return 'R'

    # --- Green ---
    if 45 <= h <= 90 and s > 80:
        return 'G'

    # --- Blue ---
    if 91 <= h <= 135 and s > 80:
        return 'B'

    # --- Secondary pass with relaxed thresholds for tricky lighting ---
    if s < 80:  # low saturation = leaning white
        return 'W'
    if h <= 10 or h >= 165:
        return 'R'
    if 10 < h < 25:
        return 'O'
    if 25 <= h < 45:
        return 'Y'
    if 45 <= h < 90:
        return 'G'
    if 90 <= h < 140:
        return 'B'

    return 'W'

def draw_edge_badges(frame, h, w):
    """
    Draw colored badge labels at the 4 edges of the camera frame,
    telling the user which face color should be at each edge for
    the current scan step.
    """
    global current_scan_index
    if current_scan_index not in EDGE_COLORS:
        return
    
    edges = EDGE_COLORS[current_scan_index].copy()
    
    # When using front camera, the display is already mirrored,
    # so swap left/right badges to match the physical cube orientation
    if is_front_camera:
        edges['left'], edges['right'] = edges['right'], edges['left']
    
    badge_h, badge_w = 30, 90
    margin = 10
    
    def draw_badge(label_pos, color_code):
        bx, by = label_pos
        bgr = COLOR_BGR[color_code]
        name = COLOR_NAME[color_code]
        # Draw filled pill
        cv2.rectangle(frame, (bx, by), (bx + badge_w, by + badge_h), bgr, -1)
        cv2.rectangle(frame, (bx, by), (bx + badge_w, by + badge_h), (255, 255, 255), 1)
        # Text in contrasting color
        txt_color = (0, 0, 0) if color_code in ('W', 'Y') else (255, 255, 255)
        cv2.putText(frame, name, (bx + 5, by + 21),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, txt_color, 1, cv2.LINE_AA)
    
    # TOP EDGE — centered
    draw_badge(((w - badge_w) // 2, margin), edges['top'])
    # BOTTOM EDGE — centered
    draw_badge(((w - badge_w) // 2, h - badge_h - margin), edges['bottom'])
    # LEFT EDGE — vertically centered
    draw_badge((margin, (h - badge_h) // 2), edges['left'])
    # RIGHT EDGE — vertically centered
    draw_badge((w - badge_w - margin, (h - badge_h) // 2), edges['right'])


def draw_direction_arrow(frame, h, w):
    """
    Draw a clean, minimal instruction banner on the camera feed.
    Edge badges already show orientation — we just add a simple text hint.
    """
    global current_scan_index
    
    # Draw a semi-transparent banner at the top
    overlay = frame.copy()
    cv2.rectangle(overlay, (0, 0), (w, 44), (0, 0, 0), -1)
    cv2.addWeighted(overlay, 0.55, frame, 0.45, 0, frame)
    
    if current_scan_index == 0:
        cv2.putText(frame, "Hold WHITE face to camera", (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        return
        
    prev_index = current_scan_index - 1
    
    if prev_index < 0 or prev_index not in ROTATION_GUIDE:
        return
    
    guide = ROTATION_GUIDE[prev_index]
    text = guide['text']
    
    # Draw direction text in the banner
    cv2.putText(frame, text, (10, 30),
                cv2.FONT_HERSHEY_SIMPLEX, 0.55, (130, 210, 255), 2, cv2.LINE_AA)

def make_error_frame(message="Camera unavailable"):
    """Generate a plain dark frame with an error message when camera fails."""
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    cv2.putText(frame, message, (60, 240),
                cv2.FONT_HERSHEY_SIMPLEX, 0.9, (80, 80, 255), 2, cv2.LINE_AA)
    _, buf = cv2.imencode('.jpg', frame)
    return buf.tobytes()

def generate_frames():
    import time
    fail_count = 0
    MAX_FAILS = 10

    while True:
        success, frame = read_frame_with_retry(retries=3)

        if not success:
            fail_count += 1
            # Send an error placeholder frame instead of dying
            err_bytes = make_error_frame(f"Camera unavailable (attempt {fail_count})")
            yield (b'--frame\r\n'
                   b'Content-Type: image/jpeg\r\n\r\n' + err_bytes + b'\r\n')
            if fail_count >= MAX_FAILS:
                # Give up entirely — client will see last placeholder frame
                break
            time.sleep(0.5)
            continue

        fail_count = 0  # reset on success

        # Mirror the frame naturally so it's not confusing for the user
        frame = cv2.flip(frame, 1)

        h, w, _ = frame.shape
        rects = get_drawing_coords(w, h)

        # Draw the target regions
        for i, (x1, y1, x2, y2) in enumerate(rects):
            cv2.rectangle(frame, (x1, y1), (x2, y2), (255, 255, 255), 2)

            # Predict color live in the center of the rect
            cx = (x1 + x2) // 2
            cy = (y1 + y2) // 2

            # Larger 15x15 sample region for more robust color reading
            roi = frame[max(0,cy-8):cy+8, max(0,cx-8):cx+8]
            if roi.shape[0] > 0 and roi.shape[1] > 0:
                try:
                    hsv_roi = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
                    avg_h = np.median(hsv_roi[:,:,0])
                    avg_s = np.median(hsv_roi[:,:,1])
                    avg_v = np.median(hsv_roi[:,:,2])
                    color_code = hsv_to_cube_color(avg_h, avg_s, avg_v)
                    cv2.putText(frame, color_code, (x1+5, y1+25),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 3)
                    cv2.putText(frame, color_code, (x1+5, y1+25),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
                except Exception:
                    pass

        # Draw direction arrow overlay
        draw_direction_arrow(frame, h, w)
        draw_edge_badges(frame, h, w)

        try:
            ret, buffer = cv2.imencode('.jpg', frame)
            if not ret:
                continue
            frame_bytes = buffer.tobytes()
        except Exception:
            continue

        yield (b'--frame\r\n'
               b'Content-Type: image/jpeg\r\n\r\n' + frame_bytes + b'\r\n')

# ── Static file serving ──────────────────────────────────────────────────────
import os
FRONTEND_DIR = os.path.dirname(os.path.abspath(__file__))

@app.route('/')
def index():
    return send_from_directory(FRONTEND_DIR, 'index.html')

@app.route('/<path:filename>')
def static_files(filename):
    return send_from_directory(FRONTEND_DIR, filename)

# ── Video & API routes ────────────────────────────────────────────────────────
@app.route('/solve', methods=['GET'])
def solve_cube():
    cube = request.args.get('cube')
    validation_errors = validate_kociemba_cube(cube)

    if validation_errors:
        return jsonify({
            "error": "Invalid cube state",
            "validationErrors": validation_errors
        }), 400

    if kociemba is None:
        return jsonify({
            "error": "kociemba is not installed on the server"
        }), 503

    try:
        solution = kociemba.solve(cube)
        return jsonify({
            "solution": solution,
            "source": "Kociemba API"
        })
    except Exception as e:
        return jsonify({
            "error": "Cube is not physically solvable",
            "validationErrors": [str(e)]
        }), 400

@app.route('/video_feed')
def video_feed():
    # Video streaming route
    return Response(generate_frames(), mimetype='multipart/x-mixed-replace; boundary=frame')

@app.route('/api/capture/<face_name>', methods=['POST'])
def capture_face(face_name):
    global current_scan_index

    if face_name not in scanned_faces:
        return jsonify({"error": "Invalid face name"}), 400

    success, frame = read_frame_with_retry(retries=5)
    if not success:
        return jsonify({"error": "Could not read from camera after multiple attempts. Check that your webcam is connected and not used by another app."}), 500

    # Must mirror just like feed
    frame = cv2.flip(frame, 1)
        
    colors = sample_face_colors(frame)
    
    scanned_faces[face_name] = colors
    
    # Advance scan index so the video feed shows the next direction arrow
    current_scan_index += 1
    
    return jsonify({
        "success": True, 
        "face": face_name, 
        "colors": colors
    })

@app.route('/api/state', methods=['GET'])
def get_state():
    return jsonify(scanned_faces)

@app.route('/api/camera_type', methods=['POST'])
def set_camera_type():
    """Set whether using front camera (mirrored) or back camera."""
    global is_front_camera
    from flask import request
    data = request.get_json(force=True)
    is_front_camera = data.get('front', True)
    return jsonify({"success": True, "is_front_camera": is_front_camera})

@app.route('/api/camera/stop', methods=['POST'])
def stop_camera():
    release_camera()
    return jsonify({"success": True})

@app.route('/api/undo', methods=['POST'])
def undo_capture():
    """Clear the last captured face and decrement scan index."""
    global current_scan_index
    scan_order = ['U', 'D', 'F', 'R', 'B', 'L']
    if current_scan_index > 0:
        current_scan_index -= 1
        face = scan_order[current_scan_index]
        scanned_faces[face] = None
        return jsonify({"success": True, "cleared_face": face, "new_index": current_scan_index})
    return jsonify({"success": False, "error": "Nothing to undo"})

@app.route('/api/retake/<face_name>', methods=['POST'])
def retake_face(face_name):
    """Clear a specific face and all faces captured after it; reset scan index."""
    global current_scan_index
    scan_order = ['U', 'D', 'F', 'R', 'B', 'L']
    if face_name not in scan_order:
        return jsonify({"error": "Invalid face name"}), 400
    face_idx = scan_order.index(face_name)
    # Clear from this face onward
    for f in scan_order[face_idx:]:
        scanned_faces[f] = None
    current_scan_index = face_idx
    return jsonify({"success": True, "retake_face": face_name, "new_index": face_idx})

@app.route('/api/reset', methods=['POST'])
def reset_state():
    global current_scan_index
    for f in scanned_faces:
        scanned_faces[f] = None
    current_scan_index = 0
    return jsonify({"success": True})

if __name__ == '__main__':
    print("Starting Vision Server on http://127.0.0.1:5000")
    print("Press Ctrl+C to stop")
    try:
        app.run(host='127.0.0.1', port=5000, threaded=True, use_reloader=False)
    finally:
        release_camera()
        print("Camera released. Server stopped.")
