let webcamStream = null;
let allStudents = [];
let allAttendance = [];
let attendanceMode = "subject"; // "daily" (School) or "subject" (University)

function setMode(mode) {
  attendanceMode = mode === "daily" ? "daily" : "subject";
  localStorage.setItem("attendanceMode", attendanceMode);

  const dailyBtn = document.getElementById("modeDailyBtn");
  const subjectBtn = document.getElementById("modeSubjectBtn");
  const subjectWrapper = document.getElementById("subjectWrapper");
  const modeHint = document.getElementById("modeHint");
  const groupLabel = document.getElementById("attGroupLabel");
  const groupInput = document.getElementById("attGroup");

  if (!dailyBtn || !subjectBtn) return;

  const isDaily = attendanceMode === "daily";
  dailyBtn.classList.toggle("active", isDaily);
  subjectBtn.classList.toggle("active", !isDaily);

  if (subjectWrapper) subjectWrapper.style.display = isDaily ? "none" : "block";
  if (modeHint) {
    modeHint.textContent = isDaily
      ? "School Mode: Each student is marked present once per day (no subject needed)."
      : "University Mode: Each student can be marked present once per subject per day.";
  }
  if (groupLabel) groupLabel.textContent = isDaily ? "Class" : "Semester / Class";
  if (groupInput) {
    groupInput.placeholder = isDaily
      ? "e.g., Class 10 or 1st Year"
      : "e.g., 6th Semester or BSCS-6";
  }
}

async function initWebcam(videoId, statusId) {
  const videoEl = document.getElementById(videoId);
  if (!videoEl) return;

  try {
    webcamStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    videoEl.srcObject = webcamStream;
  } catch (err) {
    console.error("Webcam error:", err);
    if (statusId) {
      setStatus(statusId, "Could not access webcam: " + err.message, "error");
    }
  }
}

function captureFrame(videoId) {
  const video = document.getElementById(videoId);
  if (!video || video.readyState < 2) {
    throw new Error("Webcam is not ready yet. Please allow camera permission and wait a moment.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

function setStatus(id, message, type) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = message;
  box.className = "status " + type;
}

async function registerStudent() {
  const btn = document.getElementById("regBtn");
  const studentId = document.getElementById("regId").value.trim();
  const name = document.getElementById("regName").value.trim();
  const groupName = document.getElementById("regGroup").value.trim();
  const captureFace = document.getElementById("captureFace").checked;

  if (!studentId || !name || !groupName) {
    setStatus("regStatus", "Please fill in Student ID, Name, and Class or Semester.", "error");
    return;
  }

  btn.disabled = true;
  document.getElementById("qrPreview").style.display = "none";
  setStatus("regStatus", "Registering student... (First run may take 20-30s while RetinaFace loads)", "info");

  try {
    const image = captureFace ? captureFrame("regVideo") : "";
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        student_id: studentId,
        name: name,
        class_or_semester: groupName,
        capture_face: captureFace,
        image: image
      })
    });
    const data = await res.json();
    setStatus("regStatus", data.message, data.success ? "success" : "error");

    if (data.success && data.qr_url) {
      document.getElementById("qrImg").src = data.qr_url + "?t=" + Date.now();
      document.getElementById("qrDownload").href = data.qr_url;
      document.getElementById("qrPreview").style.display = "block";
    }
  } catch (err) {
    console.error(err);
    setStatus("regStatus", "Registration error: " + err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

async function markAttendance() {
  const btn = document.getElementById("markBtn");
  const groupName = document.getElementById("attGroup").value.trim();
  const subjectInput = document.getElementById("attSubject");
  const subject = subjectInput ? subjectInput.value.trim() : "";

  if (!groupName) {
    setStatus("attStatus", "Please enter or select a Class or Semester first.", "error");
    return;
  }
  if (attendanceMode === "subject" && !subject) {
    setStatus("attStatus", "Please enter a Subject before scanning in University Mode.", "error");
    return;
  }

  btn.disabled = true;
  const sessionLabel = attendanceMode === "daily" ? "Daily Attendance" : subject;
  setStatus("attStatus", `Scanning for ${groupName} (${sessionLabel})...`, "info");

  try {
    const image = captureFrame("attVideo");
    const res = await fetch("/api/mark_attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image: image,
        class_or_semester: groupName,
        subject: subject,
        mode: attendanceMode
      })
    });
    const data = await res.json();
    setStatus("attStatus", data.message, data.success ? "success" : "error");
    if (data.annotated_image) {
      document.getElementById("resultImg").src = data.annotated_image;
    }
  } catch (err) {
    console.error(err);
    setStatus("attStatus", "Attendance scan error: " + err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

async function loadRecordsData() {
  try {
    const res = await fetch("/api/data");
    const data = await res.json();
    allStudents = data.students || [];
    allAttendance = data.attendance || [];
    populateFilters();
    renderTables();
  } catch (err) {
    console.error("Failed to load records:", err);
  }
}

function populateFilters() {
  const groupSelect = document.getElementById("filterGroup");
  const subjectSelect = document.getElementById("filterSubject");
  if (!groupSelect || !subjectSelect) return;

  const currentGroup = groupSelect.value;
  const groups = new Set();
  allStudents.forEach((s) => s.Class_or_Semester && groups.add(s.Class_or_Semester));
  allAttendance.forEach((a) => a.Class_or_Semester && groups.add(a.Class_or_Semester));

  groupSelect.innerHTML = '<option value="">All Classes / Semesters</option>';
  [...groups].sort().forEach((g) => {
    const opt = document.createElement("option");
    opt.value = g;
    opt.textContent = g;
    groupSelect.appendChild(opt);
  });
  groupSelect.value = currentGroup;

  const currentSubject = subjectSelect.value;
  const subjects = new Set();
  allAttendance.forEach((a) => a.Subject && subjects.add(a.Subject));

  subjectSelect.innerHTML = '<option value="">All Subjects</option>';
  [...subjects].sort().forEach((sub) => {
    const opt = document.createElement("option");
    opt.value = sub;
    opt.textContent = sub;
    subjectSelect.appendChild(opt);
  });
  subjectSelect.value = currentSubject;
}

function renderTables() {
  const attBody = document.getElementById("attendanceBody");
  const stuBody = document.getElementById("studentsBody");
  if (!attBody || !stuBody) return;

  const fGroup = document.getElementById("filterGroup").value.toLowerCase();
  const fSubject = document.getElementById("filterSubject").value.toLowerCase();
  const fDate = document.getElementById("filterDate").value;

  const filteredAtt = allAttendance.filter(
    (r) =>
      (!fGroup || (r.Class_or_Semester || "").toLowerCase() === fGroup) &&
      (!fSubject || (r.Subject || "").toLowerCase() === fSubject) &&
      (!fDate || r.Date === fDate)
  );

  attBody.innerHTML = filteredAtt.length
    ? filteredAtt
        .map(
          (r) => `
            <tr>
              <td>${r.Student_ID}</td>
              <td>${r.Name}</td>
              <td>${r.Class_or_Semester || ""}</td>
              <td>${r.Subject || ""}</td>
              <td>${r.Date}</td>
              <td>${r.Time}</td>
              <td>${r.Verified_By}</td>
            </tr>`
        )
        .join("")
    : '<tr><td colspan="7" style="text-align:center;color:#6b7280;">No attendance records match this filter.</td></tr>';

  const filteredStu = allStudents.filter(
    (s) => !fGroup || (s.Class_or_Semester || "").toLowerCase() === fGroup
  );

  stuBody.innerHTML = filteredStu.length
    ? filteredStu
        .map(
          (s) => `
            <tr>
              <td>${s.Student_ID}</td>
              <td>${s.Name}</td>
              <td>${s.Class_or_Semester || ""}</td>
              <td>${s.Method}</td>
              <td><button class="btn btn-red" onclick="deleteStudent('${s.Student_ID}')">Delete</button></td>
            </tr>`
        )
        .join("")
    : '<tr><td colspan="5" style="text-align:center;color:#6b7280;">No students registered for this filter.</td></tr>';
}

async function deleteStudent(studentId) {
  if (!confirm(`Delete student ${studentId}?`)) return;
  try {
    const res = await fetch("/api/delete_student", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ student_id: studentId })
    });
    const data = await res.json();
    alert(data.message);
    loadRecordsData();
  } catch (err) {
    alert("Failed to delete student: " + err.message);
  }
}

function downloadFilteredCSV() {
  const params = new URLSearchParams();
  const fGroup = document.getElementById("filterGroup").value;
  const fSubject = document.getElementById("filterSubject").value;
  const fDate = document.getElementById("filterDate").value;
  if (fGroup) params.set("class_or_semester", fGroup);
  if (fSubject) params.set("subject", fSubject);
  if (fDate) params.set("date", fDate);
  window.location.href = "/download_attendance?" + params.toString();
}

window.addEventListener("DOMContentLoaded", () => {
  if (document.getElementById("attVideo")) {
    setMode(localStorage.getItem("attendanceMode") || "subject");
    initWebcam("attVideo", "attStatus");
  }
  if (document.getElementById("regVideo")) {
    initWebcam("regVideo", "regStatus");
  }
  if (document.getElementById("attendanceBody")) {
    loadRecordsData();
  }
});