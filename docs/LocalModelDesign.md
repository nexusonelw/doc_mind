# DocMind 本地模型加载功能设计文档

## 1. 概述

本文档描述 DocMind 项目中本地模型加载功能的设计与实现。

## 2. 架构设计

### 2.1 组件关系

```
┌─────────────────────────────────────────────────────────────┐
│                      ModelManager                           │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  - 多模型管理                                        │   │
│  │  - 配置持久化                                        │   │
│  │  - 模型切换                                          │   │
│  └─────────────────────────────────────────────────────┘   │
│                          │                                  │
│                          ▼                                  │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                 LocalModelService                   │   │
│  │  ┌─────────────────────────────────────────────┐   │   │
│  │  │           node-llama-cpp                    │   │   │
│  │  │  ┌─────────┐ ┌─────────┐ ┌─────────────┐   │   │   │
│  │  │  │ Llama   │ │ Llama   │ │ LlamaChat   │   │   │   │
│  │  │  │ Model   │ │ Context │ │ Session     │   │   │   │
│  │  │  └─────────┘ └─────────┘ └─────────────┘   │   │   │
│  │  └─────────────────────────────────────────────┘   │   │
│  └─────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 核心类

#### LocalModelService
负责与本地 GGUF 模型的直接交互。

**主要功能：**
- 加载/卸载模型
- 执行推理（同步/流式）
- 扫描模型目录
- 模型信息管理

**事件：**
- `loading`: 开始加载模型
- `loaded`: 模型加载完成
- `unloaded`: 模型卸载完成
- `error`: 加载错误
- `inferenceStart`: 开始推理
- `inferenceComplete`: 推理完成
- `inferenceError`: 推理错误
- `token`: 生成 token（流式）

#### ModelManager
管理多个本地模型，提供高层 API。

**主要功能：**
- 模型注册/删除
- 模型扫描
- 模型切换
- 配置持久化
- 收藏管理

**事件：**
- `modelAdded`: 添加模型
- `modelRemoved`: 移除模型
- `modelLoading`: 开始加载模型
- `modelLoaded`: 模型加载完成
- `modelLoadError`: 加载错误
- `modelUnloaded`: 模型卸载
- `modelUpdated`: 模型更新
- `modelsUpdated`: 模型列表更新

## 3. 类型定义

```typescript
// 模型配置
interface ModelConfig {
  id: string;           // 唯一标识
  name: string;         // 显示名称
  path: string;         // 文件路径
  type: 'local' | 'remote';
  parameters?: string;  // 参数量 (如 "7B")
  description?: string; // 描述
}

// 模型加载选项
interface ModelLoadOptions {
  contextSize?: number;  // 上下文大小
  batchSize?: number;    // 批处理大小
  gpuLayers?: number;    // GPU 层数
  threads?: number;      // 线程数
}

// 推理选项
interface ModelInferenceOptions {
  maxTokens?: number;      // 最大生成 token 数
  temperature?: number;    // 温度
  topP?: number;          // Top-p 采样
  topK?: number;          // Top-k 采样
  repeatPenalty?: number; // 重复惩罚
  stopSequences?: string[]; // 停止序列
}
```

## 4. 使用示例

### 4.1 基本使用

```typescript
import { LocalModelService } from './services/LocalModelService';

const service = new LocalModelService();

// 加载模型
await service.loadModel('/path/to/model.gguf', {
  contextSize: 4096,
  gpuLayers: 0,
});

// 执行推理
const result = await service.inference('Hello, how are you?', {
  maxTokens: 100,
  temperature: 0.7,
});

console.log(result.text);

// 卸载模型
await service.unloadModel();
```

### 4.2 流式推理

```typescript
const stream = service.streamInference('Tell me a story', {
  maxTokens: 500,
});

for await (const token of stream) {
  process.stdout.write(token);
}
```

### 4.3 模型管理

```typescript
import { ModelManager } from './services/ModelManager';

const manager = new ModelManager();

// 扫描模型目录
const models = await manager.scanModels();

// 添加模型
manager.addModel({
  id: 'llama-7b',
  name: 'Llama 2 7B',
  path: '/path/to/llama-2-7b.gguf',
  type: 'local',
});

// 加载模型
await manager.loadModel('llama-7b');

// 获取当前模型
const current = manager.getCurrentModel();
```

## 5. 配置持久化

模型配置保存在 `~/.docmind/models/models.json`：

```json
{
  "models": [
    {
      "id": "llama-7b",
      "name": "Llama 2 7B",
      "path": "/Users/xxx/.docmind/models/llama-2-7b.gguf",
      "type": "local",
      "favorite": true,
      "lastUsed": "2026-03-18T10:00:00.000Z"
    }
  ],
  "updatedAt": "2026-03-18T10:00:00.000Z"
}
```

## 6. 测试

### 6.1 测试覆盖

- **LocalModelService**: 20 个测试用例
  - 文件大小格式化
  - 模型加载状态
  - 目录扫描
  - 错误处理
  - 事件系统

- **ModelManager**: 23 个测试用例
  - 初始化和配置加载
  - 模型添加/删除
  - 模型扫描
  - 收藏功能
  - 统计信息

### 6.2 运行测试

```bash
npm test              # 运行所有测试
npm test -- --watch  # 监视模式
npm run test:coverage # 生成覆盖率报告
```

## 7. 依赖

- `node-llama-cpp`: ^3.18.1 - GGUF 模型加载
- `jest`: ^30.3.0 - 测试框架
- `ts-jest`: ^29.4.6 - TypeScript 支持

## 8. 注意事项

1. **内存管理**: 模型占用大量内存，使用完毕后务必调用 `unloadModel()` 或 `dispose()`
2. **文件路径**: 所有文件操作使用绝对路径
3. **错误处理**: 所有异步操作都有适当的错误处理和事件通知
4. **线程安全**: 同一时间只能加载一个模型

## 9. 未来扩展

1. HuggingFace 模型下载集成
2. GGUF 格式验证
3. 推理性能监控
4. 模型量化支持
5. GPU 加速优化
