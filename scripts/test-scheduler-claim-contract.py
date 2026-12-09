#!/usr/bin/env python3
"""Synthetic scheduler contract, NOT a BeeZilla or PostgreSQL integration test.

Run: python3 scripts/test-scheduler-claim-contract.py
This uses an in-memory SQLite database, separate client connections, and
synthetic jobs. It never accesses a production database, provider, or scheduler.
"""
import sqlite3
import threading
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor


class Contract:
    def __init__(self):
        self.uri = f"file:scheduler-{uuid.uuid4().hex}?mode=memory&cache=shared"
        self.keep = self.connect()
        self.keep.executescript("""
            CREATE TABLE schedule (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, due_at INT NOT NULL);
            CREATE TABLE occurrence (
                schedule_id TEXT, due_at INT, agent_id TEXT, token TEXT, expires INT,
                done INT DEFAULT 0, PRIMARY KEY (schedule_id, due_at)
            );
            CREATE TABLE draft (
                schedule_id TEXT, due_at INT, agent_id TEXT, PRIMARY KEY (schedule_id, due_at)
            );
        """)

    def connect(self):
        return sqlite3.connect(self.uri, uri=True, isolation_level=None)

    def transaction(self, operation):
        db = self.connect()
        try:
            for _ in range(500):
                try:
                    db.execute("BEGIN IMMEDIATE")
                    break
                except sqlite3.OperationalError as error:
                    if "locked" not in str(error):
                        raise
                    time.sleep(.001)
            else:
                raise RuntimeError("Synthetic store lock timeout")
            result = operation(db)
            db.commit()
            return result
        finally:
            db.close()

    def add(self, job, agent, due):
        self.keep.execute("INSERT INTO schedule VALUES (?, ?, ?)", (job, agent, due))

    def claim(self, now):
        def run(db):
            candidate = db.execute("""
                SELECT s.id, s.due_at, s.agent_id
                FROM schedule s LEFT JOIN occurrence o
                  ON o.schedule_id = s.id AND o.due_at = s.due_at
                WHERE s.due_at <= ? AND (o.schedule_id IS NULL OR (NOT o.done AND o.expires <= ?))
                ORDER BY s.due_at, s.id LIMIT 1
            """, (now, now)).fetchone()
            if candidate is None:
                return None
            job, due, agent = candidate
            token = uuid.uuid4().hex
            db.execute("""
                INSERT INTO occurrence (schedule_id, due_at, agent_id, token, expires)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (schedule_id, due_at)
                DO UPDATE SET token = excluded.token, expires = excluded.expires
            """, (job, due, agent, token, now + 20))
            # Reclaims retain the original assignment, even if the schedule was retargeted.
            captured_agent = db.execute("""
                SELECT agent_id FROM occurrence WHERE schedule_id = ? AND due_at = ?
            """, (job, due)).fetchone()[0]
            return job, due, captured_agent, token
        return self.transaction(run)

    def finish(self, claim, now):
        def run(db):
            job, due, agent, _token = claim
            count = db.execute("""
                UPDATE occurrence SET done = 1
                WHERE schedule_id = ? AND due_at = ? AND agent_id = ? AND token = ?
                    AND NOT done AND expires > ?
            """, (*claim, now)).rowcount
            if not count:
                return False
            db.execute("INSERT INTO draft VALUES (?, ?, ?)", (job, due, agent))
            db.execute("UPDATE schedule SET due_at = ? WHERE id = ? AND due_at = ?", (due + 100, job, due))
            return True
        return self.transaction(run)


class ClaimContractTest(unittest.TestCase):
    def setUp(self):
        self.store = Contract()
        self.addCleanup(self.store.keep.close)

    def simultaneous_claims(self, now):
        barrier = threading.Barrier(6)
        def worker(_index):
            barrier.wait(timeout=5)
            return self.store.claim(now)
        with ThreadPoolExecutor(max_workers=6) as executor:
            return list(executor.map(worker, range(6)))

    def test_one_of_six_contenders_claims_one_occurrence(self):
        self.store.add("one", "lane-1", 100)
        self.assertEqual(sum(claim is not None for claim in self.simultaneous_claims(100)), 1)

    def test_active_lease_blocks_second_claim(self):
        self.store.add("one", "lane-1", 100)
        self.assertIsNotNone(self.store.claim(100))
        self.assertIsNone(self.store.claim(119))

    def test_crash_retry_keeps_identity_and_rejects_stale_finalization(self):
        self.store.add("one", "lane-1", 100)
        first = self.store.claim(100)
        self.store.keep.execute("UPDATE schedule SET agent_id='retargeted' WHERE id='one'")
        retry = self.store.claim(120)
        self.assertEqual(retry[:3], first[:3])
        self.assertNotEqual(retry[3], first[3])
        self.assertFalse(self.store.finish(first, 121))
        self.assertTrue(self.store.finish(retry, 121))
        self.assertFalse(self.store.finish(retry, 121))
        self.assertEqual(self.store.keep.execute("SELECT * FROM draft").fetchall(), [("one", 100, "lane-1")])

    def test_six_due_jobs_keep_their_six_agent_identities(self):
        expected = {(f"job-{i}", 100, f"lane-{i}") for i in range(6)}
        for job, due, agent in expected:
            self.store.add(job, agent, due)
        claims = self.simultaneous_claims(100)
        self.assertTrue(all(claim is not None for claim in claims))
        self.assertEqual({claim[:3] for claim in claims}, expected)
        for claim in claims:
            self.assertTrue(self.store.finish(claim, 101))
        self.assertEqual(set(self.store.keep.execute("SELECT * FROM draft").fetchall()), expected)


if __name__ == "__main__":
    unittest.main()
