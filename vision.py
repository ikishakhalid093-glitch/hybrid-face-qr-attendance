import os
os.environ["TF_ENABLE_ONEDNN_OPTS"] = "0"

import cv2
import base64
import qrcode
from deepface import DeepFace
from storage import (
    QR_CODES_DIR,
    TEMP_CAPTURE,
    clear_deepface_cache,
    get_group_faces_dir,
    safe_slug,
)

STRICT_THRESHOLD = 0.60  # Tuned for ArcFace


def decode_base64_image(data_url: str, save_path: str, max_width: int = 640) -> None:
    """Save a base64 webcam image from the browser to disk (resized for fast CPU detection)."""
    encoded = data_url.split(",", 1)[1] if "," in data_url else data_url
    with open(save_path, "wb") as f:
        f.write(base64.b64decode(encoded))

    img = cv2.imread(save_path)
    if img is not None and img.shape[1] > max_width:
        scale = max_width / float(img.shape[1])
        resized = cv2.resize(img, (max_width, int(img.shape[0] * scale)))
        cv2.imwrite(save_path, resized)


def encode_image_to_base64(img) -> str:
    """Convert an OpenCV image back to base64 to display in the browser."""
    _, buffer = cv2.imencode(".jpg", img)
    return "data:image/jpeg;base64," + base64.b64encode(buffer).decode("utf-8")


def generate_student_qr(student_id: str, name: str) -> str:
    """Generate a QR code PNG for a student and return its public /static URL."""
    qr_filename = f"{safe_slug(student_id)}_{safe_slug(name)}.png"
    qr_path = os.path.join(QR_CODES_DIR, qr_filename)
    qr_img = qrcode.make(student_id)
    qr_img.save(qr_path)
    return f"/static/qr_codes/{qr_filename}"


def register_face_photo(student_id: str, name: str, group_name: str, image_data: str):
    """Detect and verify a face with RetinaFace inside the student's Class/Semester folder."""
    group_faces_dir = get_group_faces_dir(group_name)
    face_filename = f"{student_id}_{name}.jpg"
    face_path = os.path.join(group_faces_dir, face_filename)
    decode_base64_image(image_data, face_path)
    print(f">>> [3] Running RetinaFace detection in {group_faces_dir}...", flush=True)

    try:
        DeepFace.extract_faces(
            img_path=face_path,
            detector_backend="retinaface",
            enforce_detection=True
        )
        clear_deepface_cache(group_faces_dir)
        print(">>> [4] RetinaFace verified face successfully!", flush=True)
        return "Face + QR", "Face photo verified and saved."
    except ValueError:
        if os.path.exists(face_path):
            os.remove(face_path)
        print(">>> [4] No face detected, saved as QR Only.", flush=True)
        return "QR Only", "Face could not be detected clearly (e.g., full veil/low light). Registered as QR Only."


def detect_qr_in_image(img):
    """Return (qr_data, bbox) if a QR code is detected in the OpenCV image."""
    qr_detector = cv2.QRCodeDetector()
    qr_data, bbox, _ = qr_detector.detectAndDecode(img)
    return (qr_data or "").strip(), bbox


def draw_qr_box(img, bbox, label: str, color=(255, 0, 0)) -> None:
    if bbox is not None:
        pts = bbox[0].astype(int)
        cv2.polylines(img, [pts], True, color, 3)
        cv2.putText(
            img, label, (pts[0][0], max(pts[0][1] - 10, 20)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.8, color, 2
        )


def recognize_face_in_group(img, active_group: str):
    """
    Search only inside active_group's face folder using ArcFace + RetinaFace.
    Returns (matched_student_dict_or_None, message).
    """
    group_faces_dir = get_group_faces_dir(active_group)
    face_files = [
        f for f in os.listdir(group_faces_dir)
        if f.lower().endswith((".jpg", ".jpeg", ".png"))
    ]

    if not face_files:
        return None, (
            f"No face photos registered for '{active_group}' yet. "
            "Register a student in this Class/Semester or scan a QR code."
        )

    try:
        results = DeepFace.find(
            img_path=TEMP_CAPTURE,
            db_path=group_faces_dir,
            model_name="ArcFace",
            detector_backend="retinaface",
            distance_metric="cosine",
            enforce_detection=True,
            silent=True
        )

        for df in results:
            if not df.empty:
                best_match = df.iloc[0]
                dist_cols = [c for c in df.columns if "distance" in c.lower() or "cosine" in c.lower()]
                distance = float(best_match[dist_cols[0]]) if dist_cols else 0.0

                x = int(best_match.get("source_x", 50))
                y = int(best_match.get("source_y", 50))
                w = int(best_match.get("source_w", 150))
                h = int(best_match.get("source_h", 150))

                file_stem = os.path.splitext(os.path.basename(best_match["identity"]))[0]
                parts = file_stem.rsplit("_", 1)
                s_id = parts[0]
                s_name = parts[1] if len(parts) > 1 else file_stem

                if distance <= STRICT_THRESHOLD:
                    cv2.rectangle(img, (x, y), (x + w, y + h), (0, 255, 0), 2)
                    cv2.putText(
                        img, f"{s_name} ({distance:.2f})", (x, max(y - 10, 20)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 0), 2
                    )
                    return {"id": s_id, "name": s_name, "distance": distance}, ""

                cv2.rectangle(img, (x, y), (x + w, y + h), (0, 0, 255), 2)
                cv2.putText(
                    img, "Unknown / Other Group", (x, max(y - 10, 20)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2
                )
                return None, (
                    f"No match in '{active_group}' "
                    f"(closest distance: {distance:.2f} > {STRICT_THRESHOLD})."
                )

        return None, f"Unknown face: Student is not registered in '{active_group}'."

    except ValueError:
        return None, "No face or QR code detected. Please face the camera in clear lighting."