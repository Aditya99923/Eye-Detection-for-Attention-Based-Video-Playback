from fastapi import FastAPI
from pydantic import BaseModel
import cv2
import numpy as np
import base64
import math
import mediapipe as mp

app = FastAPI()

mp_face_mesh = mp.solutions.face_mesh.FaceMesh(
    max_num_faces=1,
    refine_landmarks=True,
    min_detection_confidence=0.5,
    min_tracking_confidence=0.5,
)

# --- Tunable Detection Thresholds ---
EAR_THRESHOLD = 0.22               # Below this = eyes closed / drowsy
YAW_THRESHOLD = 25.0               # Degrees left/right before flagged as looking away
PITCH_THRESHOLD = 20.0             # Degrees up/down before flagged as looking away
DISTRACTION_FRAME_THRESHOLD = 6    # ~1.8 sec at 300ms/frame (ignores normal blinks)
FOCUS_FRAME_THRESHOLD = 3          # ~0.9 sec steady focus before clearing distraction

# 3D canonical face model (OpenCV camera coords: +X right, +Y down, +Z into scene)
MODEL_POINTS_3D = np.array([
    (0.0, 0.0, 0.0),          # Nose tip (1)
    (0.0, 330.0, 65.0),       # Chin (152)
    (-225.0, -170.0, 135.0),  # Image-left eye outer corner (33)
    (225.0, -170.0, 135.0),   # Image-right eye outer corner (263)
    (-150.0, 150.0, 125.0),   # Image-left mouth corner (61)
    (150.0, 150.0, 125.0),    # Image-right mouth corner (291)
], dtype=np.float64)

POSE_LANDMARK_IDS = [1, 152, 33, 263, 61, 291]

# Per-session debounce state
session_states = {}


class FrameData(BaseModel):
    image: str
    session_id: str = "default"


def get_session_state(session_id: str) -> dict:
    if session_id not in session_states:
        session_states[session_id] = {
            "distracted_streak": 0,
            "focused_streak": 0,
            "status": "focused",
        }
    return session_states[session_id]


def euclidean_distance(p1, p2) -> float:
    return math.sqrt((p1.x - p2.x) ** 2 + (p1.y - p2.y) ** 2)


def calculate_ear(landmarks) -> float:
    # Left eye landmarks
    left_h = euclidean_distance(landmarks[33], landmarks[133])
    left_v1 = euclidean_distance(landmarks[160], landmarks[144])
    left_v2 = euclidean_distance(landmarks[158], landmarks[153])

    # Right eye landmarks
    right_h = euclidean_distance(landmarks[362], landmarks[263])
    right_v1 = euclidean_distance(landmarks[385], landmarks[380])
    right_v2 = euclidean_distance(landmarks[387], landmarks[373])

    if left_h == 0 or right_h == 0:
        return 0.0

    ear_left = (left_v1 + left_v2) / (2.0 * left_h)
    ear_right = (right_v1 + right_v2) / (2.0 * right_h)
    return (ear_left + ear_right) / 2.0


def calculate_head_pose(landmarks, img_w: int, img_h: int) -> tuple[float, float, float]:
    image_points_2d = np.array([
        (landmarks[idx].x * img_w, landmarks[idx].y * img_h)
        for idx in POSE_LANDMARK_IDS
    ], dtype=np.float64)

    focal_length = float(img_w)
    camera_matrix = np.array([
        [focal_length, 0.0, img_w / 2.0],
        [0.0, focal_length, img_h / 2.0],
        [0.0, 0.0, 1.0],
    ], dtype=np.float64)
    dist_coeffs = np.zeros((4, 1), dtype=np.float64)

    success, rotation_vec, _ = cv2.solvePnP(
        MODEL_POINTS_3D,
        image_points_2d,
        camera_matrix,
        dist_coeffs,
        flags=cv2.SOLVEPNP_ITERATIVE,
    )
    if not success:
        return 0.0, 0.0, 0.0

    rmat, _ = cv2.Rodrigues(rotation_vec)
    angles, _, _, _, _, _ = cv2.RQDecomp3x3(rmat)

    pitch = float(angles[0])
    yaw = float(angles[1])
    roll = float(angles[2])
    return pitch, yaw, roll


@app.post("/process-frame")
async def process_frame(data: FrameData):
    try:
        encoded_data = data.image.split(",", 1)[1] if "," in data.image else data.image
        np_arr = np.frombuffer(base64.b64decode(encoded_data), np.uint8)
        img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)

        if img is None:
            return {"status": "error", "message": "Invalid image frame"}

        img_h, img_w, _ = img.shape
        img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        results = mp_face_mesh.process(img_rgb)

        state = get_session_state(data.session_id)
        ear = 0.0
        pitch, yaw, roll = 0.0, 0.0, 0.0
        frame_distracted = False
        reason = "focused"

        if results.multi_face_landmarks:
            landmarks = results.multi_face_landmarks[0].landmark
            ear = calculate_ear(landmarks)
            pitch, yaw, roll = calculate_head_pose(landmarks, img_w, img_h)

            if ear < EAR_THRESHOLD:
                frame_distracted = True
                reason = "eyes_closed"
            elif abs(yaw) > YAW_THRESHOLD:
                frame_distracted = True
                reason = "looking_sideways"
            elif abs(pitch) > PITCH_THRESHOLD:
                frame_distracted = True
                reason = "looking_up_down"
        else:
            frame_distracted = True
            reason = "no_face_detected"

        # Hysteresis & blink debouncing
        if frame_distracted:
            state["distracted_streak"] += 1
            state["focused_streak"] = 0
            if state["distracted_streak"] >= DISTRACTION_FRAME_THRESHOLD:
                state["status"] = "distracted"
        else:
            state["focused_streak"] += 1
            state["distracted_streak"] = 0
            if state["focused_streak"] >= FOCUS_FRAME_THRESHOLD:
                state["status"] = "focused"

        print(
            f"[ML] status={state['status']} | reason={reason} | "
            f"EAR={ear:.3f} | Yaw={yaw:.1f} | Pitch={pitch:.1f} | "
            f"streak={state['distracted_streak']}"
        )

        return {
            "status": state["status"],
            "reason": reason,
            "ear": round(ear, 3),
            "yaw": round(yaw, 1),
            "pitch": round(pitch, 1),
            "distracted_streak": state["distracted_streak"],
        }

    except Exception as e:
        return {"status": "error", "message": str(e)}


@app.post("/reset-state")
async def reset_state(session_id: str = "default"):
    session_states[session_id] = {
        "distracted_streak": 0,
        "focused_streak": 0,
        "status": "focused",
    }
    return {"reset": True}