"""Packet transactions: logged wherever packets change, listed beside ducks."""

from datetime import datetime, timedelta

import pytest
import sqlalchemy as sa
from application.extensions import db
from application.models.duck_transaction import DuckTransaction
from application.models.packet_transaction import PacketTransaction
from application.models.project import Project
from application.models.store_item import StoreItem
from application.models.user import User


def login_as_admin(client, admin_user):
    with client.session_transaction() as sess:
        sess["_user_id"] = str(admin_user.id)
        sess["_fresh"] = True
        sess["user"] = admin_user.id


@pytest.fixture
def ledgers(test_app, sample_user):
    """Two duck rows and three packet rows, interleaved in time."""
    base = datetime(2026, 12, 1, 12, 0, 0)
    with test_app.app_context():
        DuckTransaction.query.delete()
        PacketTransaction.query.delete()
        db.session.add_all(
            [
                DuckTransaction(user_id=sample_user.id, amount=10.0, reason="Daily ducks", timestamp=base),
                DuckTransaction(user_id=sample_user.id, amount=-3.0, reason="Trade", timestamp=base + timedelta(hours=2)),
                PacketTransaction(user_id=sample_user.id, amount=0.006, reason="Project approved: Pong", timestamp=base + timedelta(hours=1)),
                PacketTransaction(user_id=sample_user.id, amount=-0.5, reason="Purchased Chat Font Color", timestamp=base + timedelta(hours=3)),
                PacketTransaction(user_id=sample_user.id, amount=1.0, reason="Admin Adjustment", timestamp=base + timedelta(hours=4)),
            ]
        )
        db.session.commit()


def _get(client, query=""):
    resp = client.get(f"/api/admin/transactions{query}")
    assert resp.status_code == 200
    return resp.get_json()["data"]


def test_ducks_are_the_default(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    data = _get(client)

    assert {t["currency"] for t in data["transactions"]} == {"ducks"}
    assert data["total"] == 2


def test_packets_only(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    data = _get(client, "?currency=packets")

    assert [t["reason"] for t in data["transactions"]] == [
        "Admin Adjustment",
        "Purchased Chat Font Color",
        "Project approved: Pong",
    ]
    assert {t["currency"] for t in data["transactions"]} == {"packets"}
    assert data["transactions"][2]["amount"] == 0.006


def test_both_interleave_newest_first(client, sample_admin, sample_user, ledgers):
    login_as_admin(client, sample_admin)

    data = _get(client, "?currency=all")

    assert [(t["currency"], t["reason"]) for t in data["transactions"]] == [
        ("packets", "Admin Adjustment"),
        ("packets", "Purchased Chat Font Color"),
        ("ducks", "Trade"),
        ("packets", "Project approved: Pong"),
        ("ducks", "Daily ducks"),
    ]
    assert data["total"] == 5
    assert data["transactions"][0]["username"] == sample_user.username


def test_both_paginate_across_the_ledgers(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    page2 = _get(client, "?currency=all&per_page=2&page=2")

    assert page2["pages"] == 3
    assert [t["reason"] for t in page2["transactions"]] == ["Trade", "Project approved: Pong"]


def test_type_search_and_date_filters_apply_to_both(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    spent = _get(client, "?currency=all&type=spent")
    assert [t["reason"] for t in spent["transactions"]] == ["Purchased Chat Font Color", "Trade"]

    found = _get(client, "?currency=all&search=project")
    assert [t["reason"] for t in found["transactions"]] == ["Project approved: Pong"]

    other_day = _get(client, "?currency=all&date=2026-11-30")
    assert other_day["transactions"] == []
    that_day = _get(client, "?currency=all&date=2026-12-01")
    assert that_day["total"] == 5


def test_unknown_currency_falls_back_to_ducks(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    assert {t["currency"] for t in _get(client, "?currency=gold")["transactions"]} == {"ducks"}


def test_export_packets_and_both(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    packets = client.get("/api/admin/export/transactions?currency=packets").data.decode().splitlines()
    assert packets[0] == "ID,User,Amount,Reason,Timestamp,Currency"
    assert len(packets) == 4 and all(line.endswith(",packets") for line in packets[1:])

    both = client.get("/api/admin/export/transactions?currency=all").data.decode().splitlines()
    assert len(both) == 6

    ducks = client.get("/api/admin/export/transactions").data.decode().splitlines()
    assert ducks[0] == "ID,User,Amount,Reason,Timestamp"


def test_export_holds_what_the_page_is_filtered_to(client, sample_admin, ledgers):
    login_as_admin(client, sample_admin)

    def reasons(query):
        lines = client.get(f"/api/admin/export/transactions{query}").data.decode().splitlines()
        return [line.split(",")[3] for line in lines[1:]]

    assert reasons("?currency=all&type=spent") == ["Trade", "Purchased Chat Font Color"]
    assert reasons("?currency=all&search=project") == ["Project approved: Pong"]
    assert reasons("?currency=all&date=2026-11-30") == []
    assert len(reasons("?currency=all&date=2026-12-01")) == 5


def test_add_packets_logs_the_change(test_app, sample_user):
    with test_app.app_context():
        user = db.session.get(User, sample_user.id)
        PacketTransaction.query.delete()

        assert user.add_packets(2.5, reason="Admin Adjustment")
        assert user.add_packets(-1.0, min_balance=0.0, reason="Purchased Thing")
        assert not user.add_packets(-100.0, min_balance=0.0, reason="Too much")
        user.add_packets(0, reason="Nothing")
        db.session.commit()

        rows = PacketTransaction.query.order_by(PacketTransaction.id).all()
        assert [(r.amount, r.reason) for r in rows] == [
            (2.5, "Admin Adjustment"),
            (-1.0, "Purchased Thing"),
        ]


def test_adjust_packets_route_logs_it(client, sample_admin, sample_user, test_app):
    login_as_admin(client, sample_admin)
    with test_app.app_context():
        PacketTransaction.query.delete()
        db.session.commit()

    resp = client.post(
        "/api/admin/adjust_packets", data={"username": sample_user.username, "amount": "4"}
    )

    assert resp.status_code == 200
    with test_app.app_context():
        [row] = PacketTransaction.query.all()
        assert (row.user_id, row.amount, row.reason) == (sample_user.id, 4.0, "Admin Adjustment")


def test_shop_purchase_logs_the_price(client, test_app):
    with test_app.app_context():
        item = StoreItem.query.first()
        buyer = User(username="ledger_buyer", packets=item.base_price + 1, is_approved=True)
        buyer.set_password("pass123")
        db.session.add(buyer)
        db.session.commit()
        buyer_id, item_id, price, name = buyer.id, item.id, item.base_price, item.name
    with client.session_transaction() as sess:
        sess["user"] = buyer_id
        sess["_user_id"] = str(buyer_id)

    assert client.post(f"/api/shop/purchase/{item_id}").status_code == 200

    with test_app.app_context():
        [row] = PacketTransaction.query.filter_by(user_id=buyer_id).all()
        assert (row.amount, row.reason) == (-price, f"Purchased {name}")


def test_project_review_logs_award_change_and_retraction(client, sample_admin, sample_user, test_app):
    login_as_admin(client, sample_admin)
    with test_app.app_context():
        PacketTransaction.query.delete()
        starting_packets = db.session.get(User, sample_user.id).packets
        project = Project(name="Pong", user_id=sample_user.id)
        db.session.add(project)
        db.session.commit()
        project_id = project.id
    url = f"/api/admin/handle-project-review/{project_id}"

    client.post(url, json={"action": "approve", "packet_reward": 0.5})
    client.post(url, json={"action": "approve", "packet_reward": 0.75})
    client.post(url, json={"action": "reject", "teacher_comment": "Try again"})

    with test_app.app_context():
        rows = PacketTransaction.query.order_by(PacketTransaction.id).all()
        assert [(r.amount, r.reason) for r in rows] == [
            (0.5, "Project approved: Pong"),
            (0.25, "Project award changed: Pong"),
            (-0.75, "Project sent back: Pong"),
        ]
        # The log adds up to the balance change: sent back, the student is where they began
        assert db.session.get(User, sample_user.id).packets == pytest.approx(starting_packets)


def test_sending_a_project_back_takes_no_more_than_the_student_has_left(
    client, sample_admin, sample_user, monkeypatch
):
    """A purchase that lands while the teacher sends the project back is not overlooked."""
    login_as_admin(client, sample_admin)
    sample_user.packets = 1.0
    project = Project(name="Pong", user_id=sample_user.id, status="approved", packets_awarded=1.0)
    db.session.add(project)
    db.session.commit()
    student_id = sample_user.id
    PacketTransaction.query.delete()
    db.session.commit()
    real_add_packets = User.add_packets
    purchases = [0.6]

    def purchase_first(self, amount, **kwargs):
        if purchases:
            db.session.execute(
                sa.update(User)
                .where(User.id == student_id)
                .values(packets=User.packets - purchases.pop())
                .execution_options(synchronize_session=False)
            )
        return real_add_packets(self, amount, **kwargs)

    monkeypatch.setattr(User, "add_packets", purchase_first)

    response = client.post(
        f"/api/admin/handle-project-review/{project.id}",
        json={"action": "reject", "teacher_comment": "Try again"},
    )

    assert response.status_code == 200
    db.session.expire_all()
    assert db.session.get(User, student_id).packets == 0
    [row] = PacketTransaction.query.all()
    assert (row.amount, row.reason) == (pytest.approx(-0.4), "Project sent back: Pong")
