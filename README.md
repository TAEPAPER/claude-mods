# claude-mods

TAEPAPER가 직접 만든 Claude 데스크톱 앱 mod 마켓플레이스입니다.

## 플러그인

| 이름 | 설명 |
| --- | --- |
| [todo](./todo) | 채팅 옆 프로젝트별 할 일 패널 (`/todo`). 할 일은 `~/.claude/todo/todos.json`에 저장되고 여러 세션 사이에 자동으로 맞춰집니다. |

## 설치

Claude Code 메시지 창에서:

```
/plugin marketplace add TAEPAPER/claude-mods
/plugin install todo@taepaper-mods
```

터미널에서:

```
claude plugin marketplace add TAEPAPER/claude-mods
claude plugin install todo@taepaper-mods
```

설치 후 새 세션에서 `/todo`를 입력하면 패널이 열립니다.

## 라이선스

MIT
