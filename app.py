import io
import cv2
import traceback
import pandas as pd
from flask import Flask, render_template, request, jsonify, send_file

from policies import get_policy
from storage import (
    TEMP_CAPTURE,
    delete_student_files,
    load_attendance_df,
    load_students_df,
    mark_attendance_record,
    safe_slug,
    save_students_df,
)
from vision import (
    decode_base64_image,
    detect_qr_in_image,
    draw_qr_box,
    encode_image_to_base64,
    generate_student_qr,
    recognize_face_in_group,
    register_face_photo,
)

app = Flask(__name__)


@app.route("/")
def index():
    return render_template("attendance.html", active_page="attendance")


@app.route("/register")
def register_page():
    return render_template("register.html", active_page="register")


@app.route("/records")
def records_page():
    return render_template("records.html", active_page="records")


@app.route("/api/register", methods=["POST"])
def register_student():
    print(">>> [1] /api/register request received!", flush=True)
    try:
        data = request.get_json(force=True)
        student_id = data.get("student_id", "").strip()
        name = data.get("name", "").strip().replace("_", " ")
        group_name = data.get("class_or_semester", "").strip()
        capture_face = data.get("capture_face", True)
        image_data = data.get("image", "")

        if not student_id or not name or not group_name:
            return jsonify({"success": False, "message": "Student ID, Name, and Class/Semester are required."}), 400

        df_students = load_students_df()
        if student_id in df_students["Student_ID"].values:
            return jsonify({"success": False, "message": f"Student ID '{student_id}' is already registered."}), 400

        qr_url = generate_student_qr(student_id, name)
        print(">>> [2] QR code saved.", flush=True)

        method = "QR Only"
        face_note = ""
        if capture_face and image_data:
            method, face_note = register_face_photo(student_id, name, group_name, image_data)

        new_row = pd.DataFrame([{
            "Student_ID": student_id,
            "Name": name,
            "Class_or_Semester": group_name,
            "Method": method
        }])
        save_students_df(pd.concat([df_students, new_row], ignore_index=True))

        print(f">>> [5] Registered {student_id} ({group_name})!", flush=True)
        return jsonify({
            "success": True,
            "message": f"Registered {name} ({student_id}) in {group_name} | Mode: {method}. {face_note}",
            "qr_url": qr_url,
            "method": method
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "message": f"Server error: {str(e)}"}), 500


@app.route("/api/mark_attendance", methods=["POST"])
def mark_attendance():
    print(">>> /api/mark_attendance request received!", flush=True)
    try:
        data = request.get_json(force=True)
        image_data = data.get("image", "")
        active_group = data.get("class_or_semester", "").strip()
        raw_subject = data.get("subject", "").strip()
        mode = data.get("mode", "subject").strip().lower()

        if not active_group:
            return jsonify({"success": False, "message": "Please select a Class or Semester first."}), 400
        if not image_data:
            return jsonify({"success": False, "message": "No image received from webcam."}), 400

        policy = get_policy(mode)
        try:
            resolved_subject = policy.resolve_subject(raw_subject)
        except ValueError as ve:
            return jsonify({"success": False, "message": str(ve)}), 400

        decode_base64_image(image_data, TEMP_CAPTURE)
        img = cv2.imread(TEMP_CAPTURE)
        df_students = load_students_df()

        recognized = False
        messages = []

        # Step A: Check QR code first
        qr_data, bbox = detect_qr_in_image(img)
        if qr_data:
            matched = df_students[df_students["Student_ID"] == qr_data]
            if not matched.empty:
                row = matched.iloc[0]
                s_id = row["Student_ID"]
                s_name = row["Name"]
                s_group = row["Class_or_Semester"]

                if s_group.lower() == active_group.lower():
                    recognized = True
                    draw_qr_box(img, bbox, f"QR: {s_name}", color=(255, 0, 0))
                    _, msg = mark_attendance_record(
                        s_id, s_name, active_group, resolved_subject, "QR Code", policy
                    )
                    messages.append(msg)
                else:
                    draw_qr_box(img, bbox, "WRONG SESSION", color=(0, 140, 255))
                    messages.append(
                        f"Wrong Class/Semester: {s_name} ({s_id}) belongs to '{s_group}', not '{active_group}'."
                    )
            else:
                messages.append(f"Unregistered QR Code detected: {qr_data}")

        # Step B: Face recognition inside active_group folder
        if not recognized and not qr_data:
            face_match, face_msg = recognize_face_in_group(img, active_group)
            if face_match:
                recognized = True
                _, msg = mark_attendance_record(
                    face_match["id"],
                    face_match["name"],
                    active_group,
                    resolved_subject,
                    "Face Recognition",
                    policy
                )
                messages.append(msg)
            elif face_msg:
                messages.append(face_msg)

        df_attendance = load_attendance_df()
        return jsonify({
            "success": recognized,
            "message": " | ".join(messages),
            "annotated_image": encode_image_to_base64(img),
            "attendance": df_attendance.to_dict(orient="records")
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({"success": False, "message": f"Server error: {str(e)}"}), 500


@app.route("/api/data", methods=["GET"])
def get_data():
    return jsonify({
        "students": load_students_df().to_dict(orient="records"),
        "attendance": load_attendance_df().to_dict(orient="records")
    })


@app.route("/download_attendance")
def download_attendance():
    df_attendance = load_attendance_df()
    f_group = request.args.get("class_or_semester", "").strip()
    f_subject = request.args.get("subject", "").strip()
    f_date = request.args.get("date", "").strip()

    if f_group:
        df_attendance = df_attendance[df_attendance["Class_or_Semester"].str.lower() == f_group.lower()]
    if f_subject:
        df_attendance = df_attendance[df_attendance["Subject"].str.lower() == f_subject.lower()]
    if f_date:
        df_attendance = df_attendance[df_attendance["Date"] == f_date]

    name_parts = ["attendance"]
    if f_group:
        name_parts.append(safe_slug(f_group))
    if f_subject:
        name_parts.append(safe_slug(f_subject))
    if f_date:
        name_parts.append(f_date)

    buf = io.BytesIO()
    buf.write(df_attendance.to_csv(index=False).encode("utf-8"))
    buf.seek(0)
    return send_file(buf, mimetype="text/csv", as_attachment=True, download_name="_".join(name_parts) + ".csv")


@app.route("/api/delete_student", methods=["POST"])
def delete_student():
    data = request.get_json(force=True)
    student_id = str(data.get("student_id", "")).strip()
    if not student_id:
        return jsonify({"success": False, "message": "Student ID is required."}), 400

    df_students = load_students_df()
    match = df_students[df_students["Student_ID"] == student_id]
    if match.empty:
        return jsonify({"success": False, "message": "Student not found."}), 404

    s_group = match.iloc[0]["Class_or_Semester"]
    save_students_df(df_students[df_students["Student_ID"] != student_id])
    delete_student_files(student_id, s_group)

    return jsonify({"success": True, "message": f"Deleted student ID: {student_id}"})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True, use_reloader=False, threaded=False)