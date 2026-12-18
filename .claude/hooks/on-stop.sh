#!/bin/bash
# .claude/hooks/on-stop.sh
# 클라우드 세션이 끝내려 할 때 scripts/check.sh를 돌리고, 실패하면 Claude를 돌려보낸다 (3번까지).
# https://claude.dev/blog/rethinking-claude-code-best-practices/ 의 스크립트에 "바뀐 게 없으면 건너뜀" 한 블록만 더했다.
# 07:40에 발송을 시작하는 예약 세션처럼 코드를 고치지 않는 세션까지 매번 검사하지 않으려는 것이다.

# Only do this in a cloud session
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 2

# Nothing changed in this session (no uncommitted files, no commits beyond main), so there is nothing to check
if [ -z "$(git status --porcelain 2>/dev/null)" ] && git diff --quiet origin/main...HEAD -- 2>/dev/null; then
  exit 0
fi

# Your checks pass, so Claude can stop
if bash scripts/check.sh > /tmp/check.log 2>&1 < /dev/null; then
  rm -f /tmp/check.tries; exit 0
fi

# Still failing after three tries, so let Claude stop
echo try >> /tmp/check.tries
if [ "$(wc -l < /tmp/check.tries)" -gt 3 ]; then
  rm -f /tmp/check.tries
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries"}'
  exit 0
fi

# Show Claude what failed, and send it back
echo "scripts/check.sh failed:" >&2
tail -n 80 /tmp/check.log | tail -c 8000 >&2
echo "If a check is wrong or you can't reach something, don't work around it. Say what's blocking you." >&2
echo "Checks failed"
exit 2
