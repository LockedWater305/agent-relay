set -euo pipefail
export NODE_ENV=production BZ_PROBE_SHOTS=/tmp/shots-real
node scripts/stand-in-model.mjs --port 8250 --delay 800 > /tmp/stand-in-hive.log 2>&1 &
stand_in_pid=$!
cp node_modules/@electric-sql/pglite/dist/pglite.data \
   node_modules/@electric-sql/pglite/dist/pglite.wasm \
   node_modules/@electric-sql/pglite/dist/initdb.wasm \
   .output/server/_libs/
# Bunny-only: Code Monkey is a starter on every account now (#369), and this probe
# follows agents[0] from a one-agent account (agents.ts says the same with the same
# variable). The default pair is checked by scripts/test-brain.ts and the #369 probe
# below, which run on the real starter set.
PORT=8249 BZ_STARTER_AGENTS=bunny AGENT_RELAY_DEV_MAIL=1 \
  BETTER_AUTH_URL=http://127.0.0.1:8249 \
  BETTER_AUTH_TRUSTED_ORIGINS=http://127.0.0.1:8249 \
  BETTER_AUTH_SECRET=ci-agent-hive-secret \
  BZ_CHAT_BASE_URL=http://127.0.0.1:8250/v1 \
  BZ_CHAT_KEY=ci-stand-in BZ_CHAT_MODEL=stand-in BZ_EXTRACT_MODEL=stand-in \
  BZ_MAIL_LOG="$PWD/.data/outbound-mail.jsonl" \
  node .output/server/index.mjs > /tmp/agent-hive-server.log 2>&1 &
server_pid=$!
trap 'kill $server_pid $stand_in_pid 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null http://127.0.0.1:8249/buzzy/talk; then break; fi
  sleep 2
done
set +e
BZ_FAKE_LLM=http://127.0.0.1:8250 \
  BZ_MAIL_LOG="$PWD/.data/outbound-mail.jsonl" \
  npm run test:agent-hive -- http://127.0.0.1:8249
probe_rc=$?
set -e
if [ "$probe_rc" -ne 0 ]; then
  tail -60 /tmp/agent-hive-server.log
  tail -20 /tmp/stand-in-hive.log
fi
node scripts/print-shots.mjs /tmp/shots-real
exit "$probe_rc"
