from abc import ABC, abstractmethod


class AttendancePolicy(ABC):
    """Base class defining how attendance rules work for any institution."""

    @abstractmethod
    def resolve_subject(self, subject: str) -> str:
        """Return the subject label to store in attendance.csv."""
        pass

    @abstractmethod
    def is_already_marked(self, df_attendance, student_id: str, today: str, group_name: str, subject: str) -> bool:
        """Check whether the student is already marked present under this policy."""
        pass

    @abstractmethod
    def duplicate_message(self, name: str, student_id: str, group_name: str, subject: str) -> str:
        """Return the notice shown when a duplicate scan occurs."""
        pass


class SchoolPolicy(AttendancePolicy):
    """School Mode: marks each student once per day (no subject required)."""

    def resolve_subject(self, subject: str) -> str:
        return "Daily Attendance"

    def is_already_marked(self, df_attendance, student_id: str, today: str, group_name: str, subject: str) -> bool:
        return (
            (df_attendance["Student_ID"] == str(student_id)) &
            (df_attendance["Date"] == today)
        ).any()

    def duplicate_message(self, name: str, student_id: str, group_name: str, subject: str) -> str:
        return f"Notice: {name} ({student_id}) is already marked present today (School Daily Mode)."


class UniversityPolicy(AttendancePolicy):
    """University Mode: marks each student once per subject per day."""

    def resolve_subject(self, subject: str) -> str:
        cleaned = (subject or "").strip()
        if not cleaned:
            raise ValueError("Please enter a Subject before scanning in University Mode.")
        return cleaned

    def is_already_marked(self, df_attendance, student_id: str, today: str, group_name: str, subject: str) -> bool:
        return (
            (df_attendance["Student_ID"] == str(student_id)) &
            (df_attendance["Date"] == today) &
            (df_attendance["Class_or_Semester"].str.lower() == group_name.lower()) &
            (df_attendance["Subject"].str.lower() == subject.lower())
        ).any()

    def duplicate_message(self, name: str, student_id: str, group_name: str, subject: str) -> str:
        return f"Notice: {name} ({student_id}) is already marked present today for {subject} ({group_name})."


def get_policy(mode: str) -> AttendancePolicy:
    """Factory function to return the matching policy object."""
    if (mode or "").strip().lower() == "daily":
        return SchoolPolicy()
    return UniversityPolicy()