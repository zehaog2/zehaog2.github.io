"""Keeps the public solver inside Vercel's free monthly processor time.

Counts processor seconds, not runs: 26 guests cost under one second, 30 guests can cost 20.
Every copy of the function shares the counts through Vercel's Runtime Cache. If that is
unreachable, each copy counts on its own. The cache has a free allowance too (1M reads and
200K writes a month), so refusals are remembered for a moment instead of being looked up again.
"""
import hashlib
import ipaddress
import os
import secrets
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

try:
    from vercel.cache import RuntimeCache
    shared = RuntimeCache(namespace="party-seating", strict=True)
except ImportError:  # local use without the package
    shared = None

# Seconds a day for everyone together. The free plan has 4 hours a month, about 480 a day.
DAY_SECONDS = float(os.environ.get("SOLVER_DAILY_SECONDS", "400"))
VISITOR_SECONDS = DAY_SECONDS / 2  # so one visitor cannot use up everyone's day
MIN_SECONDS = 1  # every run counts at least this much, which also caps the number of runs
SLOT, SLOT_TTL, SETTLE = "running", 40, 0.3

local = {}  # key -> (value, expiry)
refused = {}  # key -> refuse without looking until this time


class Limited(Exception):
    def __init__(self, message, wait, busy=False):
        super().__init__(message)
        self.wait, self.busy = max(1, int(wait)), busy


def _shared_get(key, sure=False):
    """Failed reads get a second try. With `sure`, so do empty ones: a hiccup must not look like zero."""
    if shared is None:
        return None
    for last in (False, True):
        try:
            value = shared.get(key)
            if value is not None or last or not sure:
                return value
        except Exception:  # unreachable or over its allowance
            pass
        if not last:
            time.sleep(0.1)
    return None


def _get(key):
    value = _shared_get(key)
    if value is not None:
        return value
    value, expiry = local.get(key, (None, 0))
    return value if time.time() < expiry else None


def _set(key, value, ttl):
    for old in [k for k, (_, expiry) in list(local.items()) if expiry < time.time()]:
        local.pop(old, None)
    local[key] = (value, time.time() + ttl)
    for _ in range(2):
        try:
            return shared.set(key, value, {"ttl": ttl})
        except Exception:
            pass


def _spent(key):
    """Seconds counted so far. Totals only grow during a day, so the higher copy is the right one."""
    value, expiry = local.get(key, (0, 0))
    return max(_shared_get(key, sure=True) or 0, value if time.time() < expiry else 0)


def _delete(key):
    local.pop(key, None)
    try:
        shared.delete(key)
    except Exception:
        pass


def visitor_id(address, day):
    """A daily code instead of the address itself. One home's IPv6 range counts as one visitor."""
    try:
        ip = ipaddress.ip_address(address)
        if ip.version == 6:
            address = str(ipaddress.ip_network((ip, 64), strict=False))
    except ValueError:
        address = "unknown"
    return hashlib.sha256(f"{day} {address}".encode()).hexdigest()[:20]


@contextmanager
def allowance(address, worst):
    """Let one run through, or raise Limited. `worst` is the most processor seconds it can use."""
    now = datetime.now(timezone.utc)
    midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    left, day = int((midnight - now).total_seconds()) + 1, now.date()
    everyone, visitor = f"all-{day}", f"one-{visitor_id(address, day)}"

    busy = Limited("Someone else is using the optimizer. Try again in a few seconds.", 4, busy=True)
    all_used = Limited("The optimizer has used up today's free computing time. It resets at midnight UTC.", left)
    share_used = Limited("You have used your share of today's computing time. It resets at midnight UTC.", left)

    def refuse_if(key, hold, error, over):
        if over:
            if len(refused) > 5000:
                refused.clear()
            refused[key] = min(time.time() + hold, midnight.timestamp())
            raise error

    for key, error in ((everyone, all_used), (visitor, share_used), (SLOT, busy)):
        if time.time() < refused.get(key, 0):
            raise error
    if time.time() < local.get(SLOT, (None, 0))[1]:
        raise busy
    # The slot comes first: while a run is going, the totals include its full possible cost.
    refuse_if(SLOT, 1, busy, _get(SLOT))
    refuse_if(everyone, 60, all_used, (_get(everyone) or 0) >= DAY_SECONDS)
    refuse_if(visitor, 60, share_used, (_get(visitor) or 0) >= VISITOR_SECONDS)

    # One run at a time. If several arrive together, the last to sign keeps the slot and the rest wait.
    token = secrets.token_hex(8)
    _set(SLOT, token, SLOT_TTL)
    time.sleep(SETTLE)
    if _get(SLOT) != token:
        if local.get(SLOT, (None,))[0] == token:
            local.pop(SLOT, None)
        raise busy

    # Only the slot's owner changes the totals, so they are read once and then written twice.
    before = {key: _spent(key) for key in (everyone, visitor)}

    def charge(seconds):
        for key, used in before.items():
            _set(key, round(used + seconds, 2), left)

    charge(worst)  # paid up front, so a run that is cut off still counts
    started = time.process_time()
    try:
        yield _shared_get(SLOT, sure=True) == token  # True when all copies are counting together
    finally:
        charge(max(MIN_SECONDS, time.process_time() - started))
        if _get(SLOT) == token:
            _delete(SLOT)
