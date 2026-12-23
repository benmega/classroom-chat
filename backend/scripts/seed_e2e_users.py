import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

if os.getenv("FLASK_ENV", "development").lower() == "production":
    sys.exit("Refusing to seed test users with FLASK_ENV=production.")

from application import create_app
from application.commands.quiz_seed import seed_quizzes
from application.extensions import db
from application.models.user import User

app = create_app()
if "prod_users" in app.config["SQLALCHEMY_DATABASE_URI"]:
    sys.exit("Refusing to seed test users into the production database.")

with app.app_context():
    users_to_create = [
        {"username": "ben", "role": "admin", "password": "password"},
        {"username": "blossomstudent01", "role": "student", "password": "password"},
        {"username": "test_parent", "role": "parent", "password": "password"},
    ]
    for u in users_to_create:
        user = User.query.filter_by(username=u["username"]).first()
        if not user:
            new_user = User(username=u["username"], role=u["role"], is_approved=True)
            new_user.set_password(u["password"])
            db.session.add(new_user)
            print(f"Created user {u['username']}")
        else:
            print(f"User {u['username']} already exists")
    # The first-visit tour is a modal that would cover the pages the specs click on.
    names = [u["username"] for u in users_to_create]
    User.query.filter(User.username.in_(names)).update({"has_seen_tutorial": True})
    db.session.commit()

    parent = User.query.filter_by(username="test_parent").first()
    student = User.query.filter_by(username="blossomstudent01").first()
    if student not in parent.children:
        parent.children.append(student)
        db.session.commit()
    print("Test users seeded.")
    print(f"Quizzes seeded: {seed_quizzes()}")
