"""轻量补列：create_all 不会改已有表。兼容 SQLite 与 PostgreSQL。"""
import time
from sqlalchemy import inspect, text

from app.db import engine


def _table_columns(conn, table: str) -> set[str]:
    dialect = conn.dialect.name
    if dialect == "sqlite":
        rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
        return {str(row[1]) for row in rows}
    insp = inspect(conn)
    if not insp.has_table(table):
        return set()
    return {c["name"] for c in insp.get_columns(table)}


def _drop_column(conn, table: str, column: str) -> None:
    if column not in _table_columns(conn, table):
        return
    conn.execute(text(f"ALTER TABLE {table} DROP COLUMN {column}"))


def _add_column(conn, table: str, column: str, ddl: str) -> None:
    cols = _table_columns(conn, table)
    if not cols:
        return  # 表由 create_all 创建；兼容仅有部分旧表的升级环境。
    if column not in cols:
        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {ddl}"))


def ensure_schema() -> None:
    with engine.begin() as conn:
        for name, ddl in (
            ("version", "version INTEGER DEFAULT 1 NOT NULL"),
            ("pending_operation", "pending_operation VARCHAR(64)"),
            ("operation_deadline", "operation_deadline DOUBLE PRECISION"),
            ("creation_deadline", "creation_deadline DOUBLE PRECISION"),
            ("last_submission_id", "last_submission_id VARCHAR(64)"),
        ):
            _add_column(conn, "interview_sessions", name, ddl)
        # Old interrupted creates get one bounded recovery window after upgrade.
        conn.execute(text("UPDATE interview_sessions SET creation_deadline = :deadline "
                          "WHERE status = 'creating' AND creation_deadline IS NULL"),
                     {"deadline": time.time() + 20 * 60})
        _add_column(
            conn,
            "interview_sessions",
            "target_role",
            "target_role VARCHAR(128) DEFAULT ''",
        )
        _add_column(
            conn,
            "interview_sessions",
            "target_company",
            "target_company VARCHAR(128) DEFAULT ''",
        )
        _add_column(conn, "resumes", "deleted_at", "deleted_at TIMESTAMP")
        conn.execute(text("DROP INDEX IF EXISTS uq_resumes_active_sample_user"))
        _drop_column(conn, "resumes", "is_sample")
        _drop_column(conn, "resumes", "analysis_json")
        _drop_column(conn, "resumes", "review_tree_json")
        _add_column(
            conn,
            "resumes",
            "stored_path",
            "stored_path VARCHAR(512) DEFAULT ''",
        )
        # 旧版自定义端点 / 平台额度 / 飞书字段；当前代码不再使用。
        _drop_column(conn, "user_llm_settings", "custom_base_url")
        _drop_column(conn, "user_llm_settings", "custom_model")
        _drop_column(conn, "llm_usages", "used_platform_key")
        _drop_column(conn, "users", "platform_quota")
        _drop_column(conn, "users", "feishu_name")
        conn.execute(text("DROP INDEX IF EXISTS ix_users_feishu_open_id"))
        _drop_column(conn, "users", "feishu_open_id")
        _drop_column(conn, "users", "feishu_union_id")
        _drop_column(conn, "users", "is_test")
        _drop_column(conn, "users", "last_active_at")
        _drop_column(conn, "interview_sessions", "billing_source")
        _drop_column(conn, "interview_sessions", "quota_state")
        # 旧反馈 / 试用额度 / 每日一题 / 简历要点功能已下线且无代码引用。
        for legacy_table in (
            "user_feedbacks",
            "quota_grants",
            "daily_questions",
            "resume_bullet_notes",
        ):
            conn.execute(text(f"DROP TABLE IF EXISTS {legacy_table}"))
        _add_column(conn, "users", "is_admin", "is_admin INTEGER DEFAULT 0")
        _add_column(conn, "users", "is_disabled", "is_disabled INTEGER DEFAULT 0")
        _add_column(conn, "score_reports", "generation_status", "generation_status VARCHAR(16) DEFAULT 'unknown' NOT NULL")
        # create_all 不为已有表补索引；日期筛选避免扫描整张事实表。
        for table, column in (("users", "created_at"), ("interview_sessions", "started_at"),
                              ("answers", "created_at"), ("llm_usages", "created_at")):
            if column in _table_columns(conn, table):
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_{column} ON {table} ({column})"))
