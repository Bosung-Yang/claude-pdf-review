# Claude Code용 PDF Review

[English](README.md)

PDF를 뷰어로 열고 문장과 그림에 코멘트를 달아 Claude에게 한 번에 보내는 플러그인입니다.

![문장에 코멘트를 달고 그림에 코멘트를 쓰는 뷰어 화면](docs/screenshot.jpg)

- **문장 클릭**: 문장 단위로 코멘트를 답니다. 줄바꿈, 하이픈, 단 넘김으로 나뉜 문장도 하나로 잇습니다.
- **그림·표 드래그**: 선택한 영역을 이미지 파일로 Claude에게 전달합니다.
- **보내기**: 페이지와 인용문을 함께 채팅으로 보내고, 실제로 전달된 뒤에만 "보냄"으로 표시합니다.
- **PDF 재컴파일**: 새 PDF를 자동으로 표시하고 코멘트를 같은 문장으로 옮깁니다. 위치를 찾지 못한 코멘트는 목록에 남습니다.
- **보낸 내역 삭제**: 보낸 코멘트를 한 번에, 또는 ×로 하나씩 지웁니다. 아직 보내지 않은 코멘트는 남습니다.

Anthropic이 만든 공식 플러그인이 아닙니다.

## 필요한 것

- macOS (내장 PDFKit 사용)
- `/usr/bin/python3` (Xcode Command Line Tools, `xcode-select --install`)
- **Claude Code 2.1.335 이상.** 2.1.335와 2.1.339에서 시험했고, 2.1.195에서는 로드되지 않습니다. 얼리 액세스 기능인 플러그인 hooks 모듈을 쓰므로 이후 버전에서 동작이 바뀔 수 있습니다.

## 설치

먼저 버전을 확인하고, 2.1.335보다 낮으면 업데이트하세요.

```bash
claude --version
```

```bash
claude update
```

Claude Code 터미널 세션에서 입력합니다.

```text
/plugin install pdf-review --marketplace Bosung-Yang/claude-pdf-review
```

`y`로 마켓플레이스를 추가하고 적용 범위를 고릅니다. 셸에서는 다음과 같습니다.

```bash
claude plugin install pdf-review --marketplace Bosung-Yang/claude-pdf-review
```

데스크톱 앱에서는 입력창 옆 **+** → **Plugins** → **Add marketplace**에 `Bosung-Yang/claude-pdf-review` 입력 → **Add plugin** 순서로 설치합니다.

`unknown option '--marketplace'` 오류가 나거나 플러그인이 `failed to load`로 표시되면 Claude Code 버전이 낮은 것입니다. `claude update`를 실행한 뒤 다시 설치하세요.

## 사용법

```text
/pdf-review ~/Downloads/paper.pdf
```

데스크톱 앱에서는 Claude가 브라우저 창에 뷰어를 엽니다. 다른 환경에서는 출력된 주소를 브라우저로 여세요. 뷰어는 세션이 끝나면 꺼지지만 코멘트는 남습니다.

화면을 꺼 두는 등 세션을 약 30분 동안 쓰지 않으면 데스크톱 앱이 브라우저 창을 닫을 수 있습니다. 파일 이름 없이 실행하면 마지막 PDF가 다시 열립니다.

```text
/pdf-review
```

### 언어

기본은 영어입니다. 뷰어 오른쪽 위에서 한국어를 고르거나 다음을 입력하세요.

```text
/pdf-review --lang ko
```

설정은 다음 세션에도 유지되고, Claude에게 보내는 메시지의 언어에도 적용됩니다. `--lang en`으로 되돌립니다.

## 개인정보

- PDF는 Mac 안에서 읽고 그립니다. 뷰어 서버는 `127.0.0.1`에서만, 임의의 토큰이 든 주소로 열립니다.
- 보낸 파일 경로, 코멘트, 인용문은 일반 채팅처럼 Claude에 전달됩니다. Claude가 이미지와 PDF를 열어볼 수도 있습니다.
- 코멘트와 잘라 낸 이미지는 `~/.claude/pdf-review`에 저장됩니다. 원본 PDF는 바꾸지 않습니다. 삭제한 보낸 코멘트의 이미지는 하루 이상 지난 뒤 그 PDF를 다시 열 때 지워집니다. 모두 지우려면 이 폴더를 삭제하세요.

## 한계

- 다음 페이지로 이어지는 문장은 페이지마다 따로 선택됩니다.
- 표나 수식이 많은 글은 어색하게 나뉠 수 있습니다.
- 스캔한 PDF는 문장을 클릭할 수 없으니 영역을 드래그하세요.
- 암호가 걸린 PDF는 열리지 않습니다.
- PDF가 바뀌면 영역 코멘트는 그 페이지의 모양이 완전히 같을 때만 위치가 유지됩니다.

## 라이선스

[MIT](LICENSE)
