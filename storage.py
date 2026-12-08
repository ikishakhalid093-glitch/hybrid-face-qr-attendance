import os
import re
import pandas as pd
from datetime import datetime
from policies import AttendancePolicy

# Configuration & Paths
KNOWN_FACES_DIR = os.path.join("static", "known_faces")
QR_CODES_DIR = os.path.join("static", "qr_codes")
STUDENTS_CSV = "students.csv"
ATTENDANCE_CSV = "attendance.csv"
TEMP_CAPTURE = "live_capture.jpg"

STUDENT_COLS = ["Student_ID", "Name", "Class_or_Semester", "Method"]
ATTENDANCE_COLS = ["Student_ID", "Name", "Class_or_Semester", "Subject", "Date", "Time", "Verified_By"]

os.makedirs(KNOWN_FACES_DIR, exist_ok=True)
os.makedirs(QR_CODES_DIR, exist_ok=True)


def safe_slug(text: str) -> str:
    """Create a filesystem-safe folder or file slug."""
    cleaned = re.sub(r"[^A-Za-z0-9\-]+", "_", str(text).strip())
    return cleaned.strip("_") or "General"


def get_group_faces_dir(group_name: str) -> str:
    """Return the subfolder for a specific Class or Semester."""
    path = os.path.join(KNOWN_FACES_DIR, safe_slug(group_name))
    os.makedirs(path, exist_ok=True)
    return path


def load_students_df() -> pd.DataFrame:
    """Load students.csv and automatically migrate older column formats."""
    if not os.path.exists(STUDENTS_CSV):
        df = pd.DataFrame(columns=STUDENT_COLS)
        df.to_csv(STUDENTS_CSV, index=False)
        return df

    df = pd.read_csv(STUDENTS_CSV, dtype=str).fillna("")
    changed = False

    if "Class_or_Semester" not in df.columns:
        if "Class" in df.columns and "Semester" in df.columns:
            df["Class_or_Semester"] = (
                df["Class"].str.strip() + " - " + df["Semester"].str.strip()
            ).str.strip(" -")
        elif "Class" in df.columns:
            df["Class_or_Semester"] = df["Class"]
        elif "Semester" in df.columns:
            df["Class_or_Semester"] = df["Semester"]
        else:
            df["Class_or_Semester"] = "General"
        changed = True

    for col in STUDENT_COLS:
        if col not in df.columns:
            df[col] = ""
            changed = True

    df = df[STUDENT_COLS]
    if changed:
        df.to_csv(STUDENTS_CSV, index=False)
    return df


def save_students_df(df: pd.DataFrame) -> None:
    df[STUDENT_COLS].to_csv(STUDENTS_CSV, index=False)


def load_attendance_df() -> pd.DataFrame:
    """Load attendance.csv and automatically migrate older column formats."""
    if not os.path.exists(ATTENDANCE_CSV):
        df = pd.DataFrame(columns=ATTENDANCE_COLS)
        df.to_csv(ATTENDANCE_CSV, index=False)
        return df

    df = pd.read_csv(ATTENDANCE_CSV, dtype=str).fillna("")
    changed = False

    if "Class_or_Semester" not in df.columns:
        if "Class" in df.columns and "Semester" in df.columns:
            df["Class_or_Semester"] = (
                df["Class"].str.strip() + " - " + df["Semester"].str.strip()
            ).str.strip(" -")
        elif "Class" in df.columns:
            df["Class_or_Semester"] = df["Class"]
        elif "Semester" in df.columns:
            df["Class_or_Semester"] = df["Semester"]
        else:
            df["Class_or_Semester"] = "General"
        changed = True

    for col in ATTENDANCE_COLS:
        if col not in df.columns:
            df[col] = "Daily Attendance" if col == "Subject" else ""
            changed = True

    df = df[ATTENDANCE_COLS]
    if changed:
        df.to_csv(ATTENDANCE_CSV, index=False)
    return df


def clear_deepface_cache(folder_path: str) -> None:
    """Remove DeepFace embedding cache (.pkl) inside a group folder."""
    if not os.path.exists(folder_path):
        return
    for fname in os.listdir(folder_path):
        if fname.endswith(".pkl"):
            os.remove(os.path.join(folder_path, fname))


def mark_attendance_record(
    s_id: str,
    s_name: str,
    group_name: str,
    subject: str,
    method_used: str,
    policy: AttendancePolicy
):
    """Record attendance using the active AttendancePolicy (School or University)."""
    df_attendance = load_attendance_df()
    today = datetime.now().strftime("%Y-%m-%d")
    now_time = datetime.now().strftime("%H:%M:%S")

    record_subject = policy.resolve_subject(subject)

    if not policy.is_already_marked(df_attendance, s_id, today, group_name, record_subject):
        new_row = pd.DataFrame([{
            "Student_ID": str(s_id),
            "Name": s_name,
            "Class_or_Semester": group_name,
            "Subject": record_subject,
            "Date": today,
            "Time": now_time,
            "Verified_By": method_used
        }])
        df_attendance = pd.concat([df_attendance, new_row], ignore_index=True)
        df_attendance.to_csv(ATTENDANCE_CSV, index=False)
        return True, f"Attendance Marked: {s_name} ({s_id}) | {group_name} ({record_subject}) via {method_used} at {now_time}"

    return False, policy.duplicate_message(s_name, s_id, group_name, record_subject)


def delete_student_files(student_id: str, group_name: str) -> None:
    """Remove saved face photo, QR code, and DeepFace cache for a deleted student."""
    group_dir = get_group_faces_dir(group_name)
    for folder in [group_dir, KNOWN_FACES_DIR, QR_CODES_DIR]:
        if not os.path.exists(folder):
            continue
        for fname in os.listdir(folder):
            full_path = os.path.join(folder, fname)
            if not os.path.isfile(full_path):
                continue
            stem = os.path.splitext(fname)[0]
            if stem.rsplit("_", 1)[0] in (student_id, safe_slug(student_id)):
                os.remove(full_path)

    clear_deepface_cache(group_dir)
    clear_deepface_cache(KNOWN_FACES_DIR)


# Initialize/migrate CSV files on import
load_students_df()
load_attendance_df()