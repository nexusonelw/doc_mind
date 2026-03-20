# DocMind

[中文文档](README.zh-CN.md)

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Version](https://img.shields.io/badge/version-1.0.0-cyan.svg)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)
![UI Style](https://img.shields.io/badge/UI--Style-Neobrutalism%20%2B%20Minimalism-00BCD4)

**DocMind** is a privacy-first, open-source local document knowledge base client.  
With **PaddleOCR-VL** and **Llama.cpp**, it provides a fully local pipeline from document parsing, OCR, and embedding to intelligent Q&A, so your data stays on your machine.

## Features

- **Deep local OCR**: High-accuracy OCR and layout extraction for images, scanned PDFs, PPT, Word, and more.
- **Local model inference**: GGUF inference with `node-llama-cpp`, including lightweight embedding models such as Qwen3-Embedding.
- **Smart parsing mode**: Automatically prefers native PDF text and only falls back to OCR for image/garbled pages.
- **Hybrid retrieval**:
  - BM25 full-text search via SQLite FTS5
  - Vector search via cosine similarity
  - Hybrid fusion (RRF) for better retrieval quality
- **MCP tool calling**: Supports Model Context Protocol (MCP), enabling tool-aware reasoning and retrieval.
- **Modern UI**: Neobrutalism-inspired visual style with minimal interaction patterns.

## Tech Stack

- **Framework**: [Electron 33](https://www.electronjs.org/)
- **Renderer**: React 18, TypeScript, Vite
- **Local inference**: [node-llama-cpp](https://node-llama-cpp.github.io/) (Llama.cpp bindings)
- **Storage**: [Better-SQLite3](https://github.com/WiseLibs/better-sqlite3) with WAL support
- **Parsing engines**: PDF.js, Ghostscript (rendering), LibreOffice (Office conversion)

## Quick Start

### Prerequisites

1. Node.js 18+
2. `cmake` (for native bindings)
3. (Recommended) Ghostscript for higher-quality PDF rendering

### Install & Run

```bash
# 1) Clone
git clone https://github.com/nexusonelw/doc_mind.git
cd doc_mind

# 2) Install dependencies
npm install

# 3) Start dev app
npm run dev

# 4) Build packages
npm run build:mac
npm run build:win
npm run build:linux
```

## Core Modules

### Model Management

- One-click model deployment in the Model Manager UI
- OCR models: PaddleOCR-VL series (Q4/Q8/F16)
- Embedding models: Qwen3-Embedding-0.6B (quantized)

### Knowledge Base

- Multi-project isolation
- Batch OCR workflow with configurable output directory (Markdown export)

### Assistant

- Streaming responses
- Source tracing from answers to original document snippets

## Settings & Customization

- Multiple LLM providers: OpenAI, Anthropic, Zhipu, Ollama, and custom endpoints
- OCR tuning: DPI, repeat penalty, context window
- Custom system prompts per project

## Contributing

1. Fork this repository
2. Create a branch: `git checkout -b feature/AmazingFeature`
3. Commit changes: `git commit -m "feat: add AmazingFeature"`
4. Push your branch: `git push origin feature/AmazingFeature`
5. Open a Pull Request

## License

This project is licensed under the **MIT License**. See [LICENSE](LICENSE).

