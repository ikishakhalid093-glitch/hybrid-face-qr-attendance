let webcamStream = null;
let allStudents = [];
let allAttendance = [];
let attendanceMode = "subject";
let autoScanTimer = null;
let autoScanCountdown = 4;
let isScanningNow = false;
let uploadedPhotoBase64 = "";
let soundEnabled = localStorage.getItem("soundEnabled") !== "false";
let groupChartInstance = null;
let methodChartInstance = null;

// ============================================================================
// CLOCK, TOASTS & AUDIO FEEDBACK
// ============================================================================
function updateClock() {
  const clockEl = document.getElementById("liveClock");
  const dateEl = document.getElementById("liveDate");
  if (!clockEl || !dateEl) return;

  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  dateEl.textContent = now.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function toggleAudioFeedback() {
  soundEnabled = !soundEnabled;
  localStorage.setItem("soundEnabled", String(soundEnabled));
  updateSoundButtonUI();
  showToast(soundEnabled ? "Voice & chime announcements enabled" : "Audio announcements muted", "info");
}

function updateSoundButtonUI() {
  const label = document.getElementById("soundLabel");
  const icon = document.getElementById("soundIcon");
  if (!label || !icon) return;
  label.textContent = soundEnabled ? "Voice On" : "Muted";
  icon.setAttribute("data-lucide", soundEnabled ? "volume-2" : "volume-x");
  if (window.lucide) lucide.createIcons();
}

function playBeepAndSpeak(success, message) {
  if (!soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(success ? 880 : 320, ctx.currentTime);
    if (success) osc.frequency.setValueAtTime(1175, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.29);
  } catch (_) {}

  if ("speechSynthesis" in window && message) {
    window.speechSynthesis.cancel();
    const shortMsg = message.split("|")[0].trim();
    const utter = new SpeechSynthesisUtterance(shortMsg);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  }
}

function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;

  const styles = {
    success: "bg-emerald-950/95 border-emerald-500/40 text-emerald-200",
    error: "bg-rose-950/95 border-rose-500/40 text-rose-200",
    info: "bg-slate-900/95 border-indigo-500/40 text-slate-200",
  };

  const toast = document.createElement("div");
  toast.className = `pointer-events-auto px-4 py-3 rounded-xl border shadow-xl backdrop-blur text-xs font-medium transition-all ${styles[type] || styles.info}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

function setStatus(id, message, type) {
  const box = document.getElementById(id);
  if (!box) return;

  const classes = {
    success: "rounded-xl p-3.5 text-sm font-medium border bg-emerald-500/10 border-emerald-500/30 text-emerald-200",
    error: "rounded-xl p-3.5 text-sm font-medium border bg-rose-500/10 border-rose-500/30 text-rose-200",
    info: "rounded-xl p-3.5 text-sm font-medium border bg-indigo-500/10 border-indigo-500/30 text-indigo-200",
  };

  box.textContent = message;
  box.className = classes[type] || classes.info;
}

// ============================================================================
// ATTENDANCE MODE & HANDS-FREE AUTO-SCAN
// ============================================================================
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
  dailyBtn.className = isDaily
    ? "mode-card text-left p-3.5 rounded-xl border border-indigo-500 bg-indigo-500/10 transition flex items-start gap-3"
    : "mode-card text-left p-3.5 rounded-xl border border-slate-800 bg-slate-950/70 hover:border-slate-700 transition flex items-start gap-3";

  subjectBtn.className = !isDaily
    ? "mode-card text-left p-3.5 rounded-xl border border-indigo-500 bg-indigo-500/10 transition flex items-start gap-3"
    : "mode-card text-left p-3.5 rounded-xl border border-slate-800 bg-slate-950/70 hover:border-slate-700 transition flex items-start gap-3";

  if (subjectWrapper) subjectWrapper.style.display = isDaily ? "none" : "block";
  if (modeHint) {
    modeHint.textContent = isDaily
      ? "School Mode: Each student is marked present once per day (no subject needed)."
      : "University Mode: Each student can be marked present once per subject per day.";
  }
  if (groupLabel) groupLabel.textContent = isDaily ? "Class" : "Semester / Class";
  if (groupInput) {
    groupInput.placeholder = isDaily ? "e.g., Class 10 or 1st Year" : "e.g., 6th Semester or BSCS-6";
  }

  renderSessionFeed();
}

function toggleAutoScan() {
  const toggle = document.getElementById("autoScanToggle");
  const statusEl = document.getElementById("autoScanStatus");
  if (!toggle || !statusEl) return;

  if (toggle.checked) {
    autoScanCountdown = 4;
    statusEl.textContent = `Auto-Scan (${autoScanCountdown}s)`;
    statusEl.className = "text-xs font-semibold text-emerald-400";
    showToast("Hands-free Auto-Scan started (every 4 seconds)", "info");

    autoScanTimer = setInterval(() => {
      if (isScanningNow) return;
      autoScanCountdown -= 1;
      if (autoScanCountdown <= 0) {
        autoScanCountdown = 4;
        markAttendance(true);
      }
      statusEl.textContent = `Auto-Scan (${autoScanCountdown}s)`;
    }, 1000);
  } else {
    clearInterval(autoScanTimer);
    autoScanTimer = null;
    statusEl.textContent = "Auto-Scan Off";
    statusEl.className = "text-xs font-medium text-slate-300";
  }
}

// ============================================================================
// WEBCAM & PHOTO CAPTURE
// ============================================================================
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

// ============================================================================
// ATTENDANCE SCANNING & LIVE SESSION FEED
// ============================================================================
async function markAttendance(isAuto = false) {
  if (isScanningNow) return;

  const btn = document.getElementById("markBtn");
  const scanOverlay = document.getElementById("scanOverlay");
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

  isScanningNow = true;
  if (btn) btn.disabled = true;
  if (scanOverlay) scanOverlay.classList.remove("hidden");

  const sessionLabel = attendanceMode === "daily" ? "Daily Attendance" : subject;
  if (!isAuto) {
    setStatus("attStatus", `Scanning for ${groupName} (${sessionLabel})...`, "info");
  }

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

    if (data.message) {
      setStatus("attStatus", data.message, data.success ? "success" : "error");
    }

    if (data.annotated_image) {
      const img = document.getElementById("resultImg");
      const placeholder = document.getElementById("resultPlaceholder");
      const timeBadge = document.getElementById("lastScanTime");
      if (img) {
        img.src = data.annotated_image;
        img.classList.remove("hidden");
      }
      if (placeholder) placeholder.classList.add("hidden");
      if (timeBadge) timeBadge.textContent = new Date().toLocaleTimeString();
    }

    if (Array.isArray(data.attendance)) {
      allAttendance = data.attendance;
      renderSessionFeed();
    }

    if (data.success) {
      playBeepAndSpeak(true, data.message);
      showToast(data.message, "success");
    } else if (!isAuto && data.message) {
      playBeepAndSpeak(false, data.message);
    }
  } catch (err) {
    console.error(err);
    setStatus("attStatus", "Attendance scan error: " + err.message, "error");
  } finally {
    isScanningNow = false;
    if (btn) btn.disabled = false;
    if (scanOverlay) scanOverlay.classList.add("hidden");
  }
}

function renderSessionFeed() {
  const listEl = document.getElementById("sessionFeedList");
  const countEl = document.getElementById("sessionPresentCount");
  if (!listEl || !countEl) return;

  const groupVal = (document.getElementById("attGroup")?.value || "").trim().toLowerCase();
  const subjectVal = (document.getElementById("attSubject")?.value || "").trim().toLowerCase();
  const todayISO = new Date().toISOString().slice(0, 10);

  const sessionRecords = allAttendance.filter((r) => {
    const matchDate = !r.Date || r.Date === todayISO;
    const matchGroup = !groupVal || (r.Class_or_Semester || "").toLowerCase() === groupVal;
    const matchSub =
      attendanceMode === "daily" ||
      !subjectVal ||
      (r.Subject || "").toLowerCase() === subjectVal;
    return matchDate && matchGroup && matchSub;
  });

  countEl.textContent = `${sessionRecords.length} Present`;

  if (!sessionRecords.length) {
    listEl.innerHTML = '<p class="text-xs text-slate-500 py-6 text-center">No check-ins recorded for this session today yet.</p>';
    return;
  }

  listEl.innerHTML = sessionRecords
    .slice()
    .reverse()
    .map((r) => {
      const isQR = (r.Verified_By || "").toLowerCase().includes("qr");
      const badgeClass = isQR
        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
        : "bg-indigo-500/15 text-indigo-300 border-indigo-500/30";
      return `
        <div class="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800">
          <div class="min-w-0">
            <p class="text-xs font-semibold text-white truncate">${r.Name}</p>
            <p class="text-[11px] font-mono text-slate-400">${r.Student_ID} &bull; ${r.Time || ""}</p>
          </div>
          <span class="px-2 py-0.5 rounded-md text-[10px] font-semibold border ${badgeClass} shrink-0">
            ${r.Verified_By || "Verified"}
          </span>
        </div>`;
    })
    .join("");
}

// ============================================================================
// STUDENT REGISTRATION & PHOTO UPLOAD FALLBACK
// ============================================================================
function toggleFaceCaptureUI() {
  const checked = document.getElementById("captureFace")?.checked;
  const uploadBox = document.getElementById("uploadFallbackBox");
  const guide = document.getElementById("faceGuideOverlay");
  if (uploadBox) uploadBox.style.display = checked ? "block" : "none";
  if (guide) guide.style.display = checked ? "flex" : "none";
}

function handleRegFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    uploadedPhotoBase64 = e.target.result;
    const previewImg = document.getElementById("uploadPreviewImg");
    const videoEl = document.getElementById("regVideo");
    const infoBox = document.getElementById("uploadFileInfo");
    const nameSpan = document.getElementById("uploadFileName");

    if (previewImg && videoEl) {
      previewImg.src = uploadedPhotoBase64;
      previewImg.classList.remove("hidden");
      videoEl.classList.add("hidden");
    }
    if (infoBox && nameSpan) {
      nameSpan.textContent = file.name;
      infoBox.classList.remove("hidden");
    }
  };
  reader.readAsDataURL(file);
}

function clearRegFileUpload() {
  uploadedPhotoBase64 = "";
  const input = document.getElementById("regFileInput");
  const previewImg = document.getElementById("uploadPreviewImg");
  const videoEl = document.getElementById("regVideo");
  const infoBox = document.getElementById("uploadFileInfo");

  if (input) input.value = "";
  if (previewImg && videoEl) {
    previewImg.classList.add("hidden");
    videoEl.classList.remove("hidden");
  }
  if (infoBox) infoBox.classList.add("hidden");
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
  document.getElementById("qrPreview").classList.add("hidden");
  setStatus("regStatus", "Registering student... (First run may take 20-30s while RetinaFace loads)", "info");

  try {
    let image = "";
    if (captureFace) {
      image = uploadedPhotoBase64 || captureFrame("regVideo");
    }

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
      document.getElementById("passName").textContent = name;
      document.getElementById("passId").textContent = `ID: ${studentId}`;
      document.getElementById("passGroup").textContent = `Session: ${groupName}`;
      document.getElementById("passMethod").textContent = data.method || (captureFace ? "Face + QR" : "QR Only");

      document.getElementById("qrEmptyState")?.classList.add("hidden");
      document.getElementById("qrPreview").classList.remove("hidden");
      showToast(`Registered ${name} (${studentId})`, "success");
      playBeepAndSpeak(true, `Registered ${name}`);
    }
  } catch (err) {
    console.error(err);
    setStatus("regStatus", "Registration error: " + err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

// ============================================================================
// RECORDS, KPIs, CHARTS & CSV EXPORT
// ============================================================================
async function loadRecordsData() {
  try {
    const res = await fetch("/api/data");
    const data = await res.json();
    allStudents = data.students || [];
    allAttendance = data.attendance || [];

    syncDynamicDatalists();
    updateAnalyticsKPIs();
    renderAnalyticsCharts();
    populateFilters();
    renderTables();
    renderSessionFeed();
  } catch (err) {
    console.error("Failed to load records:", err);
  }
}

function syncDynamicDatalists() {
  const groupList = document.getElementById("groupList");
  const subjectList = document.getElementById("subjectList");
  if (groupList) {
    const existing = new Set([...groupList.options].map((o) => o.value));
    allStudents.forEach((s) => {
      if (s.Class_or_Semester && !existing.has(s.Class_or_Semester)) {
        const opt = document.createElement("option");
        opt.value = s.Class_or_Semester;
        groupList.appendChild(opt);
        existing.add(s.Class_or_Semester);
      }
    });
  }
  if (subjectList) {
    const existingSub = new Set([...subjectList.options].map((o) => o.value));
    allAttendance.forEach((a) => {
      if (a.Subject && !existingSub.has(a.Subject)) {
        const opt = document.createElement("option");
        opt.value = a.Subject;
        subjectList.appendChild(opt);
        existingSub.add(a.Subject);
      }
    });
  }
}

function updateAnalyticsKPIs() {
  const kpiStudents = document.getElementById("kpiTotalStudents");
  if (!kpiStudents) return;

  const todayISO = new Date().toISOString().slice(0, 10);
  const todayCount = allAttendance.filter((r) => r.Date === todayISO).length;
  const faceCount = allAttendance.filter((r) => (r.Verified_By || "").toLowerCase().includes("face")).length;
  const qrCount = allAttendance.filter((r) => (r.Verified_By || "").toLowerCase().includes("qr")).length;

  kpiStudents.textContent = allStudents.length;
  document.getElementById("kpiPresentToday").textContent = todayCount;
  document.getElementById("kpiTotalScans").textContent = allAttendance.length;
  document.getElementById("kpiFaceRatio").textContent = `${faceCount} Face / ${qrCount} QR`;
}

function renderAnalyticsCharts() {
  const groupCanvas = document.getElementById("chartGroups");
  const methodCanvas = document.getElementById("chartMethods");
  if (!groupCanvas || !methodCanvas || typeof Chart === "undefined") return;

  // Group counts
  const groupCounts = {};
  allAttendance.forEach((r) => {
    const g = r.Class_or_Semester || "Unspecified";
    groupCounts[g] = (groupCounts[g] || 0) + 1;
  });

  if (groupChartInstance) groupChartInstance.destroy();
  groupChartInstance = new Chart(groupCanvas, {
    type: "bar",
    data: {
      labels: Object.keys(groupCounts),
      datasets: [{
        label: "Attendance Check-Ins",
        data: Object.values(groupCounts),
        backgroundColor: "rgba(99, 102, 241, 0.75)",
        borderColor: "#818cf8",
        borderWidth: 1,
        borderRadius: 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.08)" } },
        y: { beginAtZero: true, ticks: { color: "#94a3b8", precision: 0 }, grid: { color: "rgba(148,163,184,0.08)" } }
      }
    }
  });

  // Method breakdown
  let faceScans = 0;
  let qrScans = 0;
  allAttendance.forEach((r) => {
    if ((r.Verified_By || "").toLowerCase().includes("qr")) qrScans += 1;
    else faceScans += 1;
  });

  if (methodChartInstance) methodChartInstance.destroy();
  methodChartInstance = new Chart(methodCanvas, {
    type: "doughnut",
    data: {
      labels: ["Face Recognition", "QR Code Fallback"],
      datasets: [{
        data: [faceScans, qrScans],
        backgroundColor: ["#6366f1", "#10b981"],
        borderColor: "#0f172a",
        borderWidth: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: { position: "bottom", labels: { color: "#cbd5e1", boxWidth: 12, padding: 14 } }
      }
    }
  });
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

function setTodayFilter() {
  const dateInput = document.getElementById("filterDate");
  if (dateInput) {
    dateInput.value = new Date().toISOString().slice(0, 10);
    renderTables();
  }
}

function resetFilters() {
  const search = document.getElementById("searchRecords");
  const group = document.getElementById("filterGroup");
  const subject = document.getElementById("filterSubject");
  const date = document.getElementById("filterDate");
  if (search) search.value = "";
  if (group) group.value = "";
  if (subject) subject.value = "";
  if (date) date.value = "";
  renderTables();
}

function renderTables() {
  const attBody = document.getElementById("attendanceBody");
  const stuBody = document.getElementById("studentsBody");
  if (!attBody || !stuBody) return;

  const fQuery = (document.getElementById("searchRecords")?.value || "").trim().toLowerCase();
  const fGroup = document.getElementById("filterGroup").value.toLowerCase();
  const fSubject = document.getElementById("filterSubject").value.toLowerCase();
  const fDate = document.getElementById("filterDate").value;

  const filteredAtt = allAttendance.filter(
    (r) =>
      (!fGroup || (r.Class_or_Semester || "").toLowerCase() === fGroup) &&
      (!fSubject || (r.Subject || "").toLowerCase() === fSubject) &&
      (!fDate || r.Date === fDate) &&
      (!fQuery ||
        (r.Name || "").toLowerCase().includes(fQuery) ||
        (r.Student_ID || "").toLowerCase().includes(fQuery))
  );

  attBody.innerHTML = filteredAtt.length
    ? filteredAtt
        .slice()
        .reverse()
        .map((r) => {
          const isQR = (r.Verified_By || "").toLowerCase().includes("qr");
          const badge = isQR
            ? "bg-amber-500/10 text-amber-300 border-amber-500/20"
            : "bg-emerald-500/10 text-emerald-300 border-emerald-500/20";
          return `
            <tr class="hover:bg-slate-800/40 transition">
              <td class="px-4 py-3 font-mono text-xs text-indigo-300">${r.Student_ID}</td>
              <td class="px-4 py-3 font-medium text-white">${r.Name}</td>
              <td class="px-4 py-3 text-slate-300">${r.Class_or_Semester || ""}</td>
              <td class="px-4 py-3 text-slate-300">${r.Subject || ""}</td>
              <td class="px-4 py-3 text-slate-300">${r.Date}</td>
              <td class="px-4 py-3 font-mono text-xs text-slate-300">${r.Time}</td>
              <td class="px-4 py-3">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${badge}">
                  ${r.Verified_By}
                </span>
              </td>
            </tr>`;
        })
        .join("")
    : '<tr><td colspan="7" class="px-4 py-8 text-center text-slate-500">No attendance records match this filter.</td></tr>';

  const filteredStu = allStudents.filter(
    (s) =>
      (!fGroup || (s.Class_or_Semester || "").toLowerCase() === fGroup) &&
      (!fQuery ||
        (s.Name || "").toLowerCase().includes(fQuery) ||
        (s.Student_ID || "").toLowerCase().includes(fQuery))
  );

  stuBody.innerHTML = filteredStu.length
    ? filteredStu
        .map(
          (s) => `
            <tr class="hover:bg-slate-800/40 transition">
              <td class="px-4 py-3 font-mono text-xs text-indigo-300">${s.Student_ID}</td>
              <td class="px-4 py-3 font-medium text-white">${s.Name}</td>
              <td class="px-4 py-3 text-slate-300">${s.Class_or_Semester || ""}</td>
              <td class="px-4 py-3">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
                  ${s.Method}
                </span>
              </td>
              <td class="px-4 py-3 text-right">
                <button type="button" onclick="deleteStudent('${s.Student_ID}')"
                  class="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-xs font-medium transition">
                  Delete
                </button>
              </td>
            </tr>`
        )
        .join("")
    : '<tr><td colspan="5" class="px-4 py-8 text-center text-slate-500">No students registered for this filter.</td></tr>';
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
    showToast(data.message, data.success ? "success" : "error");
    loadRecordsData();
  } catch (err) {
    showToast("Failed to delete student: " + err.message, "error");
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

// ============================================================================
// INITIALIZATION
// ============================================================================
window.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) lucide.createIcons();
  updateClock();
  setInterval(updateClock, 1000);
  updateSoundButtonUI();

  if (document.getElementById("attVideo")) {
    setMode(localStorage.getItem("attendanceMode") || "subject");
    initWebcam("attVideo", "attStatus");
    loadRecordsData();
  }
  if (document.getElementById("regVideo")) {
    initWebcam("regVideo", "regStatus");
  }
  if (document.getElementById("attendanceBody")) {
    loadRecordsData();
  }
});