#!/bin/bash
# scripts/check.sh — 끝내기 전(클라우드 세션의 Stop 훅)과 PR마다(CI) 통과해야 하는 검사.
# API 키·네트워크·npm 설치 없이 몇 초 안에 끝나야 한다. 오래 걸리는 검사는 여기가 아니라 CI에만 둔다.
# 새 테스트는 test/*.test.mjs로 추가하면 이 파일을 고치지 않아도 같이 돈다.
set -u
cd "$(dirname "$0")/.." || exit 1
shopt -s nullglob

failed=()
step() {
  local name="$1"; shift
  echo "▶ ${name}"
  if "$@"; then echo "✓ ${name}"; else echo "✗ ${name}"; failed+=("${name}"); fi
}

# 커밋 전 파일까지 포함해 .mjs/.js 문법 확인 (.gitignore에 걸린 node_modules 등은 제외)
syntax() {
  local status=0 f
  while IFS= read -r f; do
    node --check "$f" || status=1
  done < <(git ls-files --cached --others --exclude-standard -- '*.mjs' '*.js')
  return "$status"
}

step "문법 검사" syntax
tests=(test/*.test.mjs)
# spec: 실패한 테스트를 맨 끝에 모아 보여 준다. Stop 훅은 출력의 끝부분만 Claude에게 돌려주는데, Node 22의 기본 출력(TAP)은 실패가 중간에 묻힌다
if [ ${#tests[@]} -gt 0 ]; then step "단위 테스트" node --test --test-reporter=spec "${tests[@]}"; fi
step "Drive 보관 스크립트 테스트" node tools/drive-archive/test.mjs

if [ ${#failed[@]} -gt 0 ]; then
  echo "실패한 검사: ${failed[*]}"
  exit 1
fi
echo "모든 검사 통과"
