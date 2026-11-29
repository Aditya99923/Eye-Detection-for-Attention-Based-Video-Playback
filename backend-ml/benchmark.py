import base64
import csv
import json
import os
import time
import urllib.error
import urllib.request
import cv2
import numpy as np

API_BASE = "http://127.0.0.1:8000"
SESSION_ID = "benchmark_session"
FRAME_INTERVAL = 0.30
DEBOUNCE_WARMUP_FRAMES = 5

SCENARIOS = [
    {
        "name": "Focused (Steady Gaze)",
        "truth": "focused",
        "frames": 25,
        "instruction": "Look straight at the screen naturally.",
    },
    {
        "name": "Normal Blinking",
        "truth": "focused",
        "frames": 25,
        "instruction": "Look straight and blink naturally 3-5 times.",
    },
    {
        "name": "Eyes Closed (Drowsy)",
        "truth": "distracted",
        "frames": 25,
        "instruction": "Keep your eyes closed for the full countdown.",
    },
    {
        "name": "Looking Sideways (Yaw)",
        "truth": "distracted",
        "frames": 25,
        "instruction": "Turn your head clearly left or right (>25 deg).",
    },
    {
        "name": "Looking Down (Pitch)",
        "truth": "distracted",
        "frames": 25,
        "instruction": "Look down toward your desk or phone (>20 deg).",
    },
    {
        "name": "No Face / Occluded",
        "truth": "distracted",
        "frames": 20,
        "instruction": "Step out of frame or cover the webcam.",
    },
]


def post_json(url, payload=None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else b""
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def check_server():
    try:
        post_json(f"{API_BASE}/reset-state?session_id={SESSION_ID}")
        return True
    except Exception:
        return False


def encode_frame(frame):
    ok, buffer = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
    if not ok:
        return None
    b64 = base64.b64encode(buffer).decode("utf-8")
    return f"data:image/jpeg;base64,{b64}"


def draw_banner(frame, lines, color=(40, 180, 99)):
    display = frame.copy()
    overlay = display.copy()
    box_height = 28 * len(lines) + 20
    cv2.rectangle(overlay, (0, 0), (display.shape[1], box_height), (15, 23, 42), -1)
    cv2.addWeighted(overlay, 0.78, display, 0.22, 0, display)
    for idx, text in enumerate(lines):
        y = 28 + idx * 28
        text_color = color if idx == 0 else (240, 240, 240)
        cv2.putText(
            display,
            text,
            (14, y),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.62,
            text_color,
            2,
            cv2.LINE_AA,
        )
    return display


def wait_for_start(cap, scenario, index, total):
    while True:
        ret, frame = cap.read()
        if not ret:
            continue
        view = draw_banner(
            frame,
            [
                f"Test {index}/{total}: {scenario['name']} (Expected: {scenario['truth'].upper()})",
                scenario["instruction"],
                "Get into position, then press SPACE to begin (Q to abort).",
            ],
            color=(56, 189, 248),
        )
        cv2.imshow("Attention Proctoring Benchmark", view)
        key = cv2.waitKey(1) & 0xFF
        if key == 32:
            return True
        if key in (ord("q"), ord("Q")):
            return False


def run_scenario(cap, scenario):
    post_json(f"{API_BASE}/reset-state?session_id={SESSION_ID}")
    rows = []
    captured = 0
    trigger_time_sec = None
    start_ts = time.perf_counter()
    next_capture = start_ts
    last_telemetry = {"status": "focused", "reason": "waiting", "ear": 0.0, "yaw": 0.0, "pitch": 0.0}
    last_latency = 0.0

    while captured < scenario["frames"]:
        ret, frame = cap.read()
        if not ret:
            continue

        now = time.perf_counter()
        if now >= next_capture:
            encoded = encode_frame(frame)
            if encoded is not None:
                t0 = time.perf_counter()
                resp = post_json(
                    f"{API_BASE}/process-frame",
                    {"image": encoded, "session_id": SESSION_ID},
                )
                last_latency = (time.perf_counter() - t0) * 1000.0
                last_telemetry = resp

                pred = resp.get("status", "error")
                if scenario["truth"] == "distracted" and pred == "distracted" and trigger_time_sec is None:
                    trigger_time_sec = now - start_ts

                evaluated = (scenario["truth"] == "focused") or (captured >= DEBOUNCE_WARMUP_FRAMES)
                rows.append(
                    {
                        "scenario": scenario["name"],
                        "frame_idx": captured + 1,
                        "ground_truth": scenario["truth"],
                        "predicted_status": pred,
                        "reason": resp.get("reason", ""),
                        "ear": resp.get("ear", 0.0),
                        "yaw": resp.get("yaw", 0.0),
                        "pitch": resp.get("pitch", 0.0),
                        "latency_ms": round(last_latency, 2),
                        "evaluated": evaluated,
                    }
                )
                captured += 1
                next_capture = now + FRAME_INTERVAL

        status_color = (60, 76, 231) if last_telemetry.get("status") == "distracted" else (80, 200, 120)
        view = draw_banner(
            frame,
            [
                f"RUNNING: {scenario['name']} [{captured}/{scenario['frames']}]",
                f"Pred: {last_telemetry.get('status', '').upper()} ({last_telemetry.get('reason', '')}) | Latency: {last_latency:.1f} ms",
                f"EAR: {last_telemetry.get('ear', 0):.3f} | Yaw: {last_telemetry.get('yaw', 0):.1f} | Pitch: {last_telemetry.get('pitch', 0):.1f}",
            ],
            color=status_color,
        )
        cv2.imshow("Attention Proctoring Benchmark", view)
        if (cv2.waitKey(1) & 0xFF) in (ord("q"), ord("Q")):
            return rows, trigger_time_sec, False

    return rows, trigger_time_sec, True


def compute_metrics(all_rows, trigger_times):
    latencies = np.array([r["latency_ms"] for r in all_rows], dtype=np.float64)
    eval_rows = [r for r in all_rows if r["evaluated"]]

    tp = sum(1 for r in eval_rows if r["ground_truth"] == "distracted" and r["predicted_status"] == "distracted")
    fn = sum(1 for r in eval_rows if r["ground_truth"] == "distracted" and r["predicted_status"] == "focused")
    tn = sum(1 for r in eval_rows if r["ground_truth"] == "focused" and r["predicted_status"] == "focused")
    fp = sum(1 for r in eval_rows if r["ground_truth"] == "focused" and r["predicted_status"] == "distracted")

    total_eval = tp + tn + fp + fn
    accuracy = ((tp + tn) / total_eval * 100.0) if total_eval else 0.0
    precision = (tp / (tp + fp) * 100.0) if (tp + fp) else 0.0
    recall = (tp / (tp + fn) * 100.0) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    fpr = (fp / (fp + tn) * 100.0) if (fp + tn) else 0.0

    mean_lat = float(np.mean(latencies)) if len(latencies) else 0.0
    median_lat = float(np.median(latencies)) if len(latencies) else 0.0
    p95_lat = float(np.percentile(latencies, 95)) if len(latencies) else 0.0
    min_lat = float(np.min(latencies)) if len(latencies) else 0.0
    max_lat = float(np.max(latencies)) if len(latencies) else 0.0
    max_fps = (1000.0 / mean_lat) if mean_lat > 0 else 0.0

    lines = []
    lines.append("=" * 68)
    lines.append("ATTENTION-BASED VIDEO PROCTORING — BENCHMARK SUMMARY")
    lines.append("=" * 68)
    lines.append(f"Total Frames Captured   : {len(all_rows)}")
    lines.append(f"Evaluated Frames        : {total_eval} (excludes 5-frame debounce warmup)")
    lines.append("")
    lines.append("--- END-TO-END FRAME PROCESSING LATENCY (HTTP + Base64 + MediaPipe) ---")
    lines.append(f"Mean Latency            : {mean_lat:.2f} ms")
    lines.append(f"Median Latency (P50)    : {median_lat:.2f} ms")
    lines.append(f"95th Percentile (P95)   : {p95_lat:.2f} ms")
    lines.append(f"Min / Max Latency       : {min_lat:.2f} ms / {max_lat:.2f} ms")
    lines.append(f"Max Throughput          : {max_fps:.1f} FPS (app streams at 3.3 FPS)")
    lines.append("")
    lines.append("--- CLASSIFICATION METRICS (Positive Class = DISTRACTED) ---")
    lines.append(f"True Positives (TP)     : {tp}")
    lines.append(f"True Negatives (TN)     : {tn}")
    lines.append(f"False Positives (FP)    : {fp}")
    lines.append(f"False Negatives (FN)    : {fn}")
    lines.append(f"Accuracy                : {accuracy:.2f}%")
    lines.append(f"Precision               : {precision:.2f}%")
    lines.append(f"Recall (Sensitivity)    : {recall:.2f}%")
    lines.append(f"F1-Score                : {f1:.2f}%")
    lines.append(f"False Positive Rate     : {fpr:.2f}%")
    lines.append("")
    lines.append("--- PER-SCENARIO BREAKDOWN ---")
    lines.append(f"{'Scenario':<28} {'Acc (%)':>8} {'Mean ms':>9} {'Trigger (s)':>12}")
    lines.append("-" * 68)

    for sc in SCENARIOS:
        sc_rows = [r for r in all_rows if r["scenario"] == sc["name"]]
        if not sc_rows:
            continue
        sc_eval = [r for r in sc_rows if r["evaluated"]]
        sc_correct = sum(1 for r in sc_eval if r["predicted_status"] == r["ground_truth"])
        sc_acc = (sc_correct / len(sc_eval) * 100.0) if sc_eval else 0.0
        sc_lat = float(np.mean([r["latency_ms"] for r in sc_rows]))
        trig = trigger_times.get(sc["name"])
        trig_str = f"{trig:.2f}s" if trig is not None else ("N/A" if sc["truth"] == "focused" else "Missed")
        lines.append(f"{sc['name']:<28} {sc_acc:>7.1f}% {sc_lat:>8.1f} {trig_str:>12}")

    lines.append("=" * 68)
    return "\n".join(lines)


def main():
    if not check_server():
        print("Error: FastAPI ML server is not reachable at http://127.0.0.1:8000.")
        print("Start it first with: uvicorn main:app --reload --port 8000")
        return

    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("Error: Could not open webcam (make sure the browser tab is closed).")
        return

    all_rows = []
    trigger_times = {}

    try:
        for idx, scenario in enumerate(SCENARIOS, start=1):
            if not wait_for_start(cap, scenario, idx, len(SCENARIOS)):
                print("Benchmark aborted by user.")
                break
            rows, trig_sec, completed = run_scenario(cap, scenario)
            all_rows.extend(rows)
            trigger_times[scenario["name"]] = trig_sec
            if not completed:
                print("Benchmark aborted mid-scenario.")
                break
    finally:
        cap.release()
        cv2.destroyAllWindows()

    if not all_rows:
        return

    out_dir = os.path.dirname(os.path.abspath(__file__))
    csv_path = os.path.join(out_dir, "benchmark_frames.csv")
    summary_path = os.path.join(out_dir, "benchmark_summary.txt")

    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(all_rows[0].keys()))
        writer.writeheader()
        writer.writerows(all_rows)

    summary = compute_metrics(all_rows, trigger_times)
    with open(summary_path, "w", encoding="utf-8") as f:
        f.write(summary + "\n")

    print("\n" + summary)
    print(f"\nSaved raw frame log : {csv_path}")
    print(f"Saved report summary: {summary_path}")


if __name__ == "__main__":
    main()