/**
 * LocalModelService.ts
 * 本地模型加载服务
 * 使用 node-llama-cpp 加载本地 GGUF 模型
 */

// @ts-ignore - node-llama-cpp types may not be fully compatible
import { LlamaChatSession, LlamaModel, LlamaContext } from 'node-llama-cpp';
import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { ILogger, createDefaultLogger } from '../utils/logger';
import { ModelConfig, ModelLoadOptions, ModelInferenceOptions } from '../types/model.types';

export interface LocalModelServiceOptions {
  logger?: ILogger;
  defaultModelPath?: string;
  maxContextSize?: number;
  batchSize?: number;
}

export interface ModelInfo {
  id: string;
  name: string;
  path: string;
  size: number;
  loaded: boolean;
  contextSize?: number;
  parameters?: string;
}

export interface InferenceResult {
  text: string;
  tokensGenerated: number;
  timeMs: number;
}

export class LocalModelService extends EventEmitter {
  private logger: ILogger;
  private model: LlamaModel | null = null;
  private context: LlamaContext | null = null;
  private session: LlamaChatSession | null = null;
  private modelPath: string | null = null;
  private isLoading: boolean = false;
  private maxContextSize: number;
  private batchSize: number;

  constructor(options: LocalModelServiceOptions = {}) {
    super();
    this.logger = options.logger || createDefaultLogger();
    this.maxContextSize = options.maxContextSize || 4096;
    this.batchSize = options.batchSize || 512;
    
    if (options.defaultModelPath) {
      this.modelPath = options.defaultModelPath;
    }
  }

  /**
   * 加载本地模型
   */
  async loadModel(modelPath: string, options: ModelLoadOptions = {}): Promise<void> {
    if (this.isLoading) {
      throw new Error('Model is already loading');
    }

    if (!fs.existsSync(modelPath)) {
      throw new Error(`Model file not found: ${modelPath}`);
    }

    this.isLoading = true;
    this.emit('loading', { path: modelPath });

    try {
      this.logger.info(`Loading model from: ${modelPath}`);
      
      // 释放之前的模型
      await this.unloadModel();

      // 加载新模型
      // @ts-ignore - Constructor is private in types but works at runtime
      this.model = new LlamaModel({
        modelPath: modelPath,
        gpuLayers: options.gpuLayers ?? 0,
      });

      // 创建上下文
      // @ts-ignore - model is checked above
      this.context = await this.model.createContext({
        contextSize: options.contextSize || this.maxContextSize,
        batchSize: options.batchSize || this.batchSize,
      });

      // 创建会话
      this.session = new LlamaChatSession({
        contextSequence: this.context.getSequence(),
      });

      this.modelPath = modelPath;
      
      this.logger.info('Model loaded successfully');
      this.emit('loaded', { path: modelPath });
    } catch (error) {
      this.logger.error('Failed to load model:', error);
      this.emit('error', { error, path: modelPath });
      throw error;
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * 卸载模型
   */
  async unloadModel(): Promise<void> {
    if (this.session) {
      this.session = null;
    }
    
    if (this.context) {
      await this.context.dispose();
      this.context = null;
    }
    
    if (this.model) {
      await this.model.dispose();
      this.model = null;
    }
    
    this.modelPath = null;
    
    this.logger.info('Model unloaded');
    this.emit('unloaded');
  }

  /**
   * 执行推理
   */
  async inference(prompt: string, options: ModelInferenceOptions = {}): Promise<InferenceResult> {
    if (!this.session) {
      throw new Error('Model not loaded. Call loadModel() first.');
    }

    const startTime = Date.now();
    
    try {
      this.emit('inferenceStart', { prompt });
      
      const response = await this.session.prompt(prompt, {
        maxTokens: options.maxTokens || 2048,
        temperature: options.temperature ?? 0.7,
        topP: options.topP ?? 0.9,
        topK: options.topK ?? 40,
        repeatPenalty: options.repeatPenalty ? { penalty: options.repeatPenalty, frequency: 0, presence: 0 } : false,
        onToken: (token: string) => {
          this.emit('token', { token });
        },
      } as any);

      const timeMs = Date.now() - startTime;
      
      const result: InferenceResult = {
        text: response,
        tokensGenerated: this.estimateTokenCount(response),
        timeMs,
      };

      this.emit('inferenceComplete', result);
      
      return result;
    } catch (error) {
      this.logger.error('Inference failed:', error);
      this.emit('inferenceError', { error });
      throw error;
    }
  }

  /**
   * 流式推理
   */
  async *streamInference(prompt: string, options: ModelInferenceOptions = {}): AsyncGenerator<string> {
    if (!this.session) {
      throw new Error('Model not loaded. Call loadModel() first.');
    }

    const startTime = Date.now();
    let fullResponse = '';
    
    try {
      this.emit('inferenceStart', { prompt });
      
      const responseStream = await this.session.prompt(prompt, {
        maxTokens: options.maxTokens || 2048,
        temperature: options.temperature ?? 0.7,
        topP: options.topP ?? 0.9,
        topK: options.topK ?? 40,
        repeatPenalty: options.repeatPenalty ? { penalty: options.repeatPenalty, frequency: 0, presence: 0 } : false,
        onToken: (token: string) => {
          fullResponse += token;
          this.emit('token', { token });
        },
      } as any);

      // 逐字符返回
      for (const char of responseStream) {
        yield char;
      }

      const timeMs = Date.now() - startTime;
      
      this.emit('inferenceComplete', {
        text: fullResponse,
        tokensGenerated: this.estimateTokenCount(fullResponse),
        timeMs,
      });
    } catch (error) {
      this.logger.error('Stream inference failed:', error);
      this.emit('inferenceError', { error });
      throw error;
    }
  }

  /**
   * 获取模型信息
   */
  getModelInfo(): ModelInfo | null {
    if (!this.modelPath || !this.model) {
      return null;
    }

    const stats = fs.statSync(this.modelPath);
    
    return {
      id: path.basename(this.modelPath, '.gguf'),
      name: path.basename(this.modelPath),
      path: this.modelPath,
      size: stats.size,
      loaded: true,
      contextSize: this.maxContextSize,
    };
  }

  /**
   * 检查模型是否已加载
   */
  isModelLoaded(): boolean {
    return this.model !== null && this.session !== null;
  }

  /**
   * 获取已加载模型的路径
   */
  getLoadedModelPath(): string | null {
    return this.modelPath;
  }

  /**
   * 扫描模型目录
   */
  async scanModelDirectory(dirPath: string): Promise<ModelInfo[]> {
    if (!fs.existsSync(dirPath)) {
      return [];
    }

    const models: ModelInfo[] = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.gguf')) {
        const fullPath = path.join(dirPath, entry.name);
        const stats = fs.statSync(fullPath);
        
        models.push({
          id: path.basename(entry.name, '.gguf'),
          name: entry.name,
          path: fullPath,
          size: stats.size,
          loaded: fullPath === this.modelPath,
        });
      }
    }

    return models;
  }

  /**
   * 估算 token 数量
   */
  private estimateTokenCount(text: string): number {
    // 粗略估算：英文约 4 个字符一个 token，中文约 1.5 个字符一个 token
    const englishChars = text.match(/[a-zA-Z0-9\s]/g)?.length || 0;
    const otherChars = text.length - englishChars;
    return Math.ceil(englishChars / 4 + otherChars / 1.5);
  }

  /**
   * 格式化文件大小
   */
  static formatFileSize(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = bytes;
    let unitIndex = 0;
    
    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex++;
    }
    
    return `${size.toFixed(2)} ${units[unitIndex]}`;
  }

  /**
   * 销毁服务
   */
  async dispose(): Promise<void> {
    await this.unloadModel();
    this.removeAllListeners();
  }
}

// 单例实例
let instance: LocalModelService | null = null;

export function getLocalModelService(options?: LocalModelServiceOptions): LocalModelService {
  if (!instance) {
    instance = new LocalModelService(options);
  }
  return instance;
}

export function resetLocalModelService(): void {
  if (instance) {
    instance.dispose();
    instance = null;
  }
}
