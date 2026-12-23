"""
Application-level constants for multi-tenant classroom architecture.
Import these symbols everywhere — never use raw strings to identify
the global classroom.
"""

# Reserved classroom every authenticated user can read; only admins may post to it.
GLOBAL_CLASSROOM_ID: str = "global"

# Classroom ids with a fixed meaning: never listed, renamed, created or deleted
# through the admin API, and never joinable. "all" is the connection-cards alias.
RESERVED_CLASSROOM_IDS: frozenset = frozenset({GLOBAL_CLASSROOM_ID, "archive", "all"})

# Most rows one admin list request returns, whatever per_page asks for.
ADMIN_MAX_PER_PAGE: int = 1000

# SQLite integers are signed 64-bit: binding a larger Python int raises OverflowError.
SQLITE_MAX_INT: int = 2**63 - 1
