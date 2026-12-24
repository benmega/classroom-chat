from ..extensions import db


class ChallengeLog(db.Model):
    __tablename__ = "challenge_logs"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    domain = db.Column(db.String(100), nullable=False)
    challenge_slug = db.Column(db.String(255), nullable=False)
    timestamp = db.Column(
        db.DateTime, nullable=False, default=db.func.now(), index=True
    )
    course_id = db.Column(db.String(100), nullable=True)
    course_instance = db.Column(db.String(100), nullable=True)
    helper = db.Column(db.String(100), nullable=True)

    __table_args__ = (
        # One log per user, challenge and course instance. The same index serves the
        # filter_by(user_id=..., challenge_slug=..., course_instance=...) lookup that
        # every challenge submission makes.
        db.Index(
            "uq_challenge_logs_user_slug_instance",
            "user_id",
            "challenge_slug",
            "course_instance",
            unique=True,
        ),
        # NULLs never collide in the index above, so a log without a course instance
        # (a completion that was granted, not submitted) gets its own rule: one per
        # user and challenge.
        db.Index(
            "uq_challenge_logs_user_slug_no_instance",
            "user_id",
            "challenge_slug",
            unique=True,
            sqlite_where=db.text("course_instance IS NULL"),
            postgresql_where=db.text("course_instance IS NULL"),
        ),
        # The community achievement counts logs by lower(helper). Alembic cannot
        # reflect an expression index on SQLite: `flask db check` does not see it, and
        # a batch migration that rebuilds this table has to create it again.
        db.Index("ix_challenge_logs_helper_lower", db.func.lower(helper)),
    )

    def __repr__(self):
        return f"<ChallengeLog(user_id={self.user_id}, domain={self.domain}, slug={self.challenge_slug}, timestamp={self.timestamp})>"
