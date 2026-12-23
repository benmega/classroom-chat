from ..extensions import db
from ..utilities.helper_functions import to_utc_iso, utcnow_naive


class ParentMessage(db.Model):
    __tablename__ = "parent_messages"

    id = db.Column(db.Integer, primary_key=True)
    parent_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    subject = db.Column(db.String(255), nullable=True)
    body = db.Column(db.Text, nullable=False)
    # The children's names when the message was sent; NULL on rows written before this was kept
    student_names = db.Column(db.JSON(none_as_null=True), nullable=True)
    status = db.Column(
        db.String(20),
        default="pending",
        index=True,
    )  # pending, resolved
    created_at = db.Column(
        db.DateTime,
        default=utcnow_naive,
        index=True,
    )
    resolved_at = db.Column(db.DateTime, nullable=True)
    resolved_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Relationships
    # Deleting the parent deletes the messages; deleting the admin who resolved
    # one only clears resolved_by_id. The ORM does both itself (no
    # passive_deletes), so neither depends on the database enforcing the
    # ON DELETE rules above.
    parent = db.relationship(
        "User",
        foreign_keys=[parent_id],
        backref=db.backref(
            "parent_messages_sent",
            lazy="select",
            cascade="all, delete-orphan",
        ),
        lazy="joined",
    )
    resolved_by = db.relationship(
        "User",
        foreign_keys=[resolved_by_id],
        backref=db.backref("parent_messages_resolved", lazy="select"),
        lazy="joined",
    )

    @staticmethod
    def current_student_names(parent):
        return [c.nickname or c.username for c in (parent.children if parent else [])]

    def to_dict(self):
        parent_name = (
            self.parent.nickname or self.parent.username
            if self.parent
            else "Unknown Parent"
        )
        student_names = self.student_names
        if student_names is None:
            student_names = self.current_student_names(self.parent)
        return {
            "id": self.id,
            "parent_id": self.parent_id,
            "parent_name": parent_name,
            "parent_username": self.parent.username if self.parent else None,
            "parent_email": self.parent.email if self.parent else None,
            "student_names": student_names,
            "subject": self.subject,
            "body": self.body,
            "status": self.status,
            "created_at": to_utc_iso(self.created_at),
            "resolved_at": to_utc_iso(self.resolved_at),
            "resolved_by": (
                self.resolved_by.nickname or self.resolved_by.username
                if self.resolved_by
                else None
            ),
        }
