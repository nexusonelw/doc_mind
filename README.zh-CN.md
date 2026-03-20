# DocMind

[English README](README.md)

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Version](https://img.shields.io/badge/version-1.0.0-cyan.svg)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)
![UI Style](https://img.shields.io/badge/UI--Style-Neobrutalism%20%2B%20Minimalism-00BCD4)

**DocMind** 是一款专注于隐私保护的开源本地智能文档知识库客户端。  
它通过集成 **PaddleOCR-VL** 视觉大模型与 **Llama.cpp** 推理框架，实现从文档解析、高精度 OCR、向量化存储到智能问答的全流程本地化处理，确保数据不出本地。

## 核心特性

- **深度本地 OCR**：支持图片、扫描版 PDF、PPT、Word 等格式的高精度识别与版面理解。
- **本地模型推理**：基于 `node-llama-cpp` 运行 GGUF 模型，支持 Qwen3-Embedding 等轻量向量模型。
- **智能解析模式**：自动区分 PDF 原生文本层与图像层，优先提取文本，仅对图像/乱码页做 OCR 兜底。
- **混合检索架构**：
  - BM25 全文检索（SQLite FTS5）
  - 向量语义检索（余弦相似度）
  - RRF 融合提升检索精度
- **MCP 工具调用**：支持 Model Context Protocol (MCP)，可进行工具增强推理。
- **现代视觉风格**：采用 Neobrutalism + Minimalism 的界面风格。

## 技术架构

- **核心框架**：[Electron 33](https://www.electronjs.org/)
- **前端渲染**：React 18, TypeScript, Vite
- **本地推理**：[node-llama-cpp](https://node-llama-cpp.github.io/)（Llama.cpp bindings）
- **数据存储**：[Better-SQLite3](https://github.com/WiseLibs/better-sqlite3)（WAL 模式）
- **解析引擎**：PDF.js、Ghostscript（渲染）、LibreOffice（Office 转换）

## 快速开始

### 环境准备

1. Node.js 18+
2. `cmake`（用于编译本地 C++ 绑定）
3. （推荐）Ghostscript（提升 PDF 渲染质量）

### 安装与启动

```bash
# 1) 克隆仓库
git clone https://github.com/nexusonelw/doc_mind.git
cd doc_mind

# 2) 安装依赖
npm install

# 3) 启动开发环境
npm run dev

# 4) 打包
npm run build:mac
npm run build:win
npm run build:linux
```

## 核心模块

### 模型管理

- 通过模型管理界面一键部署模型
- OCR 模型：PaddleOCR-VL 系列（Q4/Q8/F16）
- 向量模型：Qwen3-Embedding-0.6B（量化版）

### 知识库管理

- 多项目隔离
- 批量 OCR 流程，支持 Markdown 导出目录

### 智能助手

- 流式回答
- 回答来源可追溯到原始文档片段

## 设置与自定义

- 支持 OpenAI、Anthropic、智谱、Ollama 及自定义接口
- 支持 OCR 参数调优：DPI、重复惩罚、上下文窗口
- 支持按项目自定义系统提示词

## 贡献指南

1. Fork 本仓库
2. 创建分支：`git checkout -b feature/AmazingFeature`
3. 提交代码：`git commit -m "feat: add AmazingFeature"`
4. 推送分支：`git push origin feature/AmazingFeature`
5. 发起 Pull Request

## 开源协议

本项目基于 **MIT** 协议开源，详见 [LICENSE](LICENSE)。

