import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg_pool import AsyncConnectionPool


async def open_pool(database_url: str, max_size: int = 10) -> AsyncConnectionPool:
    """Opens the pool. One direct attempt comes first: if it fails we say exactly why and where,
    because the pool itself only reports a vague timeout."""
    try:
        probe = await psycopg.AsyncConnection.connect(database_url, connect_timeout=5)
        await probe.close()
    except Exception as e:  # noqa: BLE001
        info = conninfo_to_dict(database_url)
        where = f"{info.get('user')}@{info.get('host')}:{info.get('port')}/{info.get('dbname')}"
        raise RuntimeError(f"Cannot connect to the database as {where}: {type(e).__name__}: {e}") from e
    pool = AsyncConnectionPool(database_url, min_size=1, max_size=max_size, open=False, kwargs={"connect_timeout": 5})
    await pool.open(wait=True, timeout=15)
    return pool
