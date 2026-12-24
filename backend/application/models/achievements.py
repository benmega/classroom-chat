from ..extensions import db
from ..utilities.helper_functions import to_utc_iso, utcnow_naive


class Achievement(db.Model):  # type: ignore[name-defined,misc]
    __tablename__ = "achievement"
    id = db.Column(db.Integer, primary_key=True)
    slug = db.Column(db.String(64), unique=True, nullable=False)
    name = db.Column(db.String(128), nullable=False)
    type = db.Column(
        db.String(64), nullable=False
    )  # ["ducks","project","progress","chat","consistency","community","session","trade","certificate"]
    reward = db.Column(db.Integer, nullable=False, default=1)
    description = db.Column(db.String(256), nullable=True)
    requirement_value = db.Column(db.String(128), nullable=True)
    source = db.Column(db.String(255), nullable=True)
    users = db.relationship("UserAchievement", back_populates="achievement", lazy=True)

    def to_dict(self):
        return {
            "id": self.id,
            "slug": self.slug,
            "name": self.name,
            "type": self.type,
            "reward": self.reward,
            "description": self.description,
            "requirement_value": self.requirement_value,
            "source": self.source,
        }


class UserAchievement(db.Model):  # type: ignore[name-defined,misc]
    __tablename__ = "user_achievement"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    achievement_id = db.Column(
        db.Integer, db.ForeignKey("achievement.id"), nullable=False, index=True
    )
    earned_at = db.Column(db.DateTime, default=utcnow_naive)

    # Declared here (not as a backref) so queries can name it before the mappers are configured
    achievement = db.relationship("Achievement", back_populates="users")

    __table_args__ = (db.UniqueConstraint("user_id", "achievement_id"),)

    def to_dict(self):
        return {
            "id": self.id,
            "achievement_id": self.achievement_id,
            "achievement": self.achievement.to_dict() if self.achievement else None,
            "earned_at": to_utc_iso(self.earned_at),
        }
