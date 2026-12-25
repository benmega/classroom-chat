"""
File: url_converters.py
Type: py
Summary: The converter behind <int:...> in the routes.
"""

from application.constants import SQLITE_MAX_INT
from werkzeug.exceptions import NotFound
from werkzeug.routing import IntegerConverter


class IdConverter(IntegerConverter):
    """``<int:...>`` in a URL: no row has an id above SQLITE_MAX_INT, so a larger number
    is a 404. In a query it would raise OverflowError, a 500."""

    def to_python(self, value: str) -> int:
        number: int = super().to_python(value)
        if number > SQLITE_MAX_INT:
            # A ValidationError is a 405 where the path has a rule for another method too
            raise NotFound()
        return number
