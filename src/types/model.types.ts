/**
 * model.types.ts
 * 模型相关的类型定义
 */

export interface ModelConfig {
  id: string;
  name: string;
  path: string;
  type: 'local' | 'remote';
  parameters?: string;
  description?: string;
}

export interface ModelLoadOptions {
  contextSize?: number;
  batchSize?: number;
  gpuLayers?: number;
  threads?: number;
}

export interface ModelInferenceOptions {
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  repeatPenalty?: number;
  stopSequences?: string[];
}

export interface ModelStatus {
  loaded: boolean;
  loading: boolean;
  modelPath: string | null;
  error: string | null;
}

export interface InferenceMetrics {
  tokensGenerated: number;
  tokensPerSecond: number;
  timeToFirstToken: number;
  totalTime: number;
}
