<img width="1440" height="842" alt="Screenshot 2026-11-29 153109" src="https://github.com/user-attachments/assets/824b052d-a7f6-4fd3-8f8d-3f678c57e7ff" />
<img width="1440" height="848" alt="Screenshot 2026-11-29 153035" src="https://github.com/user-attachments/assets/d18fd941-4fa4-4979-afa9-7ffff5c7488a" />
<img width="1436" height="848" alt="Screenshot 2026-11-29 152953" src="https://github.com/user-attachments/assets/4c0e7bf6-d0bc-4e86-8b44-851cbe08e62b" />
<img width="1440" height="854" alt="Screenshot 2026-11-29 152855" src="https://github.com/user-attachments/assets/6f42f25c-349b-4a48-8a33-ff64215c5e20" />
# Eye Detection for Attention-Based Video Playback

A real-time, offline-capable, full-stack video proctoring system that monitors viewer attentiveness via webcam and automatically pauses or resumes lecture playback based on eye closure, 3D head pose, and face presence.

## Key Features
- **Real-Time Biometric Tracking:** Computes Eye Aspect Ratio (EAR) and 3D head orientation (Yaw and Pitch via `cv2.solvePnP`) using MediaPipe Face Mesh (468 facial landmarks).
- **Blink & Jitter Debouncing:** Uses a stateful 6-frame (~1.8 s) consecutive distraction threshold and 3-frame focus recovery window so natural blinking never interrupts playback.
- **Automated Playback Control:** Pauses video instantly on distraction (`eyes_closed`, `looking_sideways`, `looking_up_down`, or `no_face_detected`) with toggleable hands-free auto-resume.
- **100% Offline-Ready Frontend:** Local Tailwind CSS v4 compilation and drag-and-drop local `.mp4`/`.webm` playback via browser Blob URLs.
- **Session Analytics & Persistence:** Tracks live Focus Score (%) and stores timestamped distraction logs in MongoDB (with automatic in-memory fallback if MongoDB is offline).
- **One-Click Windows Lifecycle Scripts:** Launch or stop all three services cleanly with `start.bat` and `stop.bat`.

## System Architecture

```text
[React + Vite + Tailwind v4]  ──(Socket.io / 300ms JPEG frames)──▶  [Node.js + Express Relay]
         (Port 5173)          ◀──(telemetry, pause/resume, REST)──         (Port 5000)
                                                                            │        │
                                                    (HTTP POST /process-frame)       (Mongoose)
                                                                            ▼        ▼
                                                            [Python FastAPI + MediaPipe]   [MongoDB]
                                                                    (Port 8000)          (Port 27017)
```

## Project Structure

```text
attention-proctoring-app/
├── backend-ml/
│   ├── main.py              # FastAPI server, EAR & solvePnP head-pose math, debounce logic
│   ├── benchmark.py         # Automated latency & accuracy evaluation harness
│   └── requirements.txt     # Python dependencies
├── backend-node/
│   ├── server.js            # Express REST API, Socket.io frame relay, MongoDB persistence
│   └── package.json
├── frontend/
│   ├── index.html
│   ├── postcss.config.js
│   ├── package.json
│   └── src/
│       ├── App.jsx          # Single-screen dashboard, local video uploader, reports modal
│       ├── index.css        # Local Tailwind CSS v4 styles
│       └── main.jsx
├── start.bat                # One-click Windows launcher
├── stop.bat                 # Port-based Windows shutdown script
└── .gitignore
```

## Prerequisites
- **Node.js** v20 or higher
- **Python** 3.10 or 3.11
- **MongoDB Community Server** (optional; app automatically falls back to in-memory storage if unavailable)
- Webcam

## Setup & Installation

### 1. Clone the Repository
```bash
git clone [https://github.com/Aditya99923/Eye-Detection-for-Attention-Based-Video-Playback.git](https://github.com/Aditya99923/Eye-Detection-for-Attention-Based-Video-Playback.git)
cd attention-proctoring-app
```

### 2. Python ML Engine (`backend-ml`)
```powershell
cd backend-ml
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
cd ..
```

### 3. Node.js Backend (`backend-node`)
```powershell
cd backend-node
npm install
cd ..
```

### 4. React Frontend (`frontend`)
```powershell
cd frontend
npm install
cd ..
```

## Running the Application

### Option A: One-Click Launch (Windows)
- Double-click **`start.bat`** to start FastAPI (`:8000`), Node.js (`:5000`), and Vite (`:5173`), then open `http://localhost:5173/`.
- Double-click **`stop.bat`** to terminate all services cleanly.

### Option B: Manual Startup (3 Terminals)
1. **ML Engine:** `cd backend-ml && .\venv\Scripts\activate && uvicorn main:app --reload --port 8000`
2. **Node Relay:** `cd backend-node && node server.js`
3. **Frontend:** `cd frontend && npm run dev`

## Detection Thresholds (`backend-ml/main.py`)

| Parameter | Default | Description |
| :--- | :---: | :--- |
| `EAR_THRESHOLD` | `0.22` | Flags eyes closed / drowsy when EAR drops below threshold |
| `YAW_THRESHOLD` | `25.0°` | Flags sideways head rotation |
| `PITCH_THRESHOLD` | `20.0°` | Flags upward or downward head tilt |
| `DISTRACTION_FRAME_THRESHOLD` | `6` | Consecutive distracted frames (~1.8 s at 300 ms/frame) before pause |
| `FOCUS_FRAME_THRESHOLD` | `3` | Consecutive focused frames (~0.9 s) before clearing distraction |

## Performance Evaluation
Run `python benchmark.py` inside `backend-ml` (with FastAPI running and the browser tab closed) to generate latency and classification metrics:

| Metric | Measured Value |
| :--- | :---: |
| Mean Frame Latency | _TBD ms_ |
| P95 Frame Latency | _TBD ms_ |
| Overall Accuracy | _TBD %_ |
| Normal Blinking False Positive Rate | _TBD %_ |
| Distraction Trigger Time | _~1.8 s_ |
