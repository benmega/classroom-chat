import pytest
from application.extensions import socketio
from application.models.message import Message


@pytest.fixture(autouse=True)
def setup_socketio(app):
    from application import tasks
    tasks.set_app_instance(app)


def test_socket_flow(app, sample_admin, init_db):
    flask_client = app.test_client()
    with flask_client.session_transaction() as sess:
        sess["user"] = sample_admin.id
        sess["_user_id"] = str(sample_admin.id)

    socket_client = socketio.test_client(app, flask_test_client=flask_client)
    assert socket_client.is_connected()
    # Drop what the connect itself sent (user_status_change)
    socket_client.get_received()

    socket_client.emit(
        "send_message", {"content": "Hello Socket World!", "is_global": True}
    )

    # Read received messages
    received = socket_client.get_received()
    delivered = [event for event in received if event["name"] == "message_received"]
    assert len(delivered) == 1
    assert delivered[0]["args"][0]["content"] == "Hello Socket World!"

    with app.app_context():
        msg = Message.query.filter_by(content="Hello Socket World!").first()
        assert msg is not None

    socket_client.disconnect()
