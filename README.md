# 深问 DeepAsk · 语音模拟面试

基于 FastAPI + SQLite 与内置原生 Web UI（`backend/app/web/`）的轻量语音模拟面试工具。

## 架构概览

- **后端与面试引擎**：FastAPI（`backend/app/main.py`）+ SQLite，保留 GraphRAG / Trace Graph 多轮追问、SSE 流式回答（`POST /api/interview/session/{id}/answer/stream`）与终评报告。
- **内置原生前端**：零构建 ES 模块（`backend/app/web/`），由后端直接托管静态资源，聚焦语音通话体验（开始页 -> 语音通话 -> 面试报告）。
- **语音链路**：
  - 语音合成：服务端 `edge-tts`（`zh-CN-XiaoxiaoNeural`）搭配浏览器 `speechSynthesis` 兜底。
  - 语音识别：浏览器 Web Speech `zh-CN` 连续识别（停顿 1.2s 自动提交、≥2 个汉字插话打断），并支持 `MediaRecorder` + `/api/voice/transcribe`（`faster-whisper`）与键盘文字输入兜底。
- **模型配置**：支持 `opencode-go` 与 `deepseek` 两个官方服务商；服务端可使用 `OPENCODE_GO_API_KEY` / `DEEPSEEK_API_KEY`，也可在界面右上角「模型设置」中按服务商配置。
- **简历版本接入**：通过 `RESUME_VERSIONS_DIR` 读取工作区 `resume/versions/` 存档（未设置时自动向上定位），将 `resume-cn.json` 展平后写入面试上下文。

## 快速开始

### 本机原生运行（推荐）

```bash
cd backend
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

或在工作区根目录运行：

```bash
python serve.py --open interview
```

### Docker Compose

```bash
./deploy/start-local.sh
```

默认监听 `http://127.0.0.1:8080`，启动后在右上角「模型设置」填入 API Key 即可发起语音面试。
