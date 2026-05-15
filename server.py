from flask import Flask, request, jsonify
from flask_cors import CORS
try:
    import kociemba
except ImportError:
    kociemba = None

app = Flask(__name__)
CORS(app)

VALID_FACELETS = set('URFDLB')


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

@app.route('/')
def home():
    return "Server is running"

@app.route('/solve', methods=['GET'])
def solve():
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

if __name__ == '__main__':
    app.run(debug=True)
