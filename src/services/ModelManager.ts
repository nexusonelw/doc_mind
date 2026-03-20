/**
 * ModelManager.ts
 * 模型管理器 - 管理多个本地模型
 */

import { LocalModelService, ModelInfo } from './LocalModelService';
import { ILogger, createDefaultLogger } from '../utils/logger';
import { ModelConfig, ModelLoadOptions } from '../types/model.types';
import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';

export interface ModelManagerOptions {
  logger?: ILogger;
  modelsDir?: string;
  configPath?: string;
}

export interface ManagedModel extends ModelConfig {
  info?: ModelInfo;
  lastUsed?: Date;
  favorite?: boolean;
}

export class ModelManager extends EventEmitter {
  private logger: ILogger;
  private localModelService: LocalModelService;
  private models: Map<string, ManagedModel> = new Map();
  private modelsDir: string;
  private configPath: string;

  constructor(options: ModelManagerOptions = {}) {
    super();
    this.logger = options.logger || createDefaultLogger();
    this.modelsDir = options.modelsDir || this.getDefaultModelsDir();
    this.configPath = options.configPath || path.join(this.modelsDir, 'models.json');
    
    this.localModelService = new LocalModelService({ logger: this.logger });
    
    // Ensure models directory exists
    if (!fs.existsSync(this.modelsDir)) {
      fs.mkdirSync(this.modelsDir, { recursive: true });
    }

    this.loadConfig();
  }

  /**
   * 获取默认模型目录
   */
  private getDefaultModelsDir(): string {
    const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
    return path.join(homeDir, '.docmind', 'models');
  }

  /**
   * 加载模型配置
   */
  private loadConfig(): void {
    if (fs.existsSync(this.configPath)) {
      try {
        const config = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
        if (config.models) {
          for (const model of config.models) {
            this.models.set(model.id, model);
          }
        }
        this.logger.info(`Loaded ${this.models.size} models from config`);
      } catch (error) {
        this.logger.error('Failed to load model config:', error);
      }
    }
  }

  /**
   * 保存模型配置
   */
  private saveConfig(): void {
    try {
      const config = {
        models: Array.from(this.models.values()),
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2));
    } catch (error) {
      this.logger.error('Failed to save model config:', error);
    }
  }

  /**
   * 扫描并注册模型
   */
  async scanModels(): Promise<ManagedModel[]> {
    const scannedModels = await this.localModelService.scanModelDirectory(this.modelsDir);
    
    for (const modelInfo of scannedModels) {
      const existing = this.models.get(modelInfo.id);
      if (existing) {
        // Update existing model info
        existing.info = modelInfo;
      } else {
        // Register new model
        this.models.set(modelInfo.id, {
          id: modelInfo.id,
          name: modelInfo.name,
          path: modelInfo.path,
          type: 'local',
          info: modelInfo,
        });
      }
    }

    this.saveConfig();
    this.emit('modelsUpdated', this.getAllModels());
    
    return this.getAllModels();
  }

  /**
   * 添加模型
   */
  addModel(config: ModelConfig): ManagedModel {
    if (this.models.has(config.id)) {
      throw new Error(`Model with id '${config.id}' already exists`);
    }

    if (!fs.existsSync(config.path)) {
      throw new Error(`Model file not found: ${config.path}`);
    }

    const managedModel: ManagedModel = {
      ...config,
      type: 'local',
    };

    this.models.set(config.id, managedModel);
    this.saveConfig();
    this.emit('modelAdded', managedModel);

    return managedModel;
  }

  /**
   * 移除模型
   */
  removeModel(modelId: string, deleteFile: boolean = false): void {
    const model = this.models.get(modelId);
    if (!model) {
      throw new Error(`Model '${modelId}' not found`);
    }

    // Unload if currently loaded
    if (this.isModelLoaded(modelId)) {
      this.unloadModel();
    }

    // Delete file if requested
    if (deleteFile && fs.existsSync(model.path)) {
      fs.unlinkSync(model.path);
    }

    this.models.delete(modelId);
    this.saveConfig();
    this.emit('modelRemoved', modelId);
  }

  /**
   * 加载模型
   */
  async loadModel(modelId: string, options?: ModelLoadOptions): Promise<void> {
    const model = this.models.get(modelId);
    if (!model) {
      throw new Error(`Model '${modelId}' not found`);
    }

    if (!fs.existsSync(model.path)) {
      throw new Error(`Model file not found: ${model.path}`);
    }

    this.emit('modelLoading', { modelId });

    try {
      await this.localModelService.loadModel(model.path, options);
      
      model.lastUsed = new Date();
      model.info = this.localModelService.getModelInfo() || undefined;
      this.saveConfig();

      this.emit('modelLoaded', { modelId, model });
    } catch (error) {
      this.emit('modelLoadError', { modelId, error });
      throw error;
    }
  }

  /**
   * 卸载当前模型
   */
  async unloadModel(): Promise<void> {
    await this.localModelService.unloadModel();
    this.emit('modelUnloaded');
  }

  /**
   * 获取当前加载的模型
   */
  getCurrentModel(): ManagedModel | null {
    const loadedPath = this.localModelService.getLoadedModelPath();
    if (!loadedPath) return null;

    for (const model of this.models.values()) {
      if (model.path === loadedPath) {
        return model;
      }
    }

    return null;
  }

  /**
   * 检查模型是否已加载
   */
  isModelLoaded(modelId?: string): boolean {
    if (!this.localModelService.isModelLoaded()) {
      return false;
    }

    if (modelId) {
      const currentModel = this.getCurrentModel();
      return currentModel?.id === modelId;
    }

    return true;
  }

  /**
   * 获取所有模型
   */
  getAllModels(): ManagedModel[] {
    return Array.from(this.models.values());
  }

  /**
   * 获取模型
   */
  getModel(modelId: string): ManagedModel | undefined {
    return this.models.get(modelId);
  }

  /**
   * 获取本地模型服务
   */
  getLocalModelService(): LocalModelService {
    return this.localModelService;
  }

  /**
   * 设置收藏
   */
  setFavorite(modelId: string, favorite: boolean): void {
    const model = this.models.get(modelId);
    if (model) {
      model.favorite = favorite;
      this.saveConfig();
      this.emit('modelUpdated', model);
    }
  }

  /**
   * 获取模型目录
   */
  getModelsDir(): string {
    return this.modelsDir;
  }

  /**
   * 获取模型统计信息
   */
  getStats(): {
    totalModels: number;
    loadedModel: string | null;
    totalSize: number;
  } {
    let totalSize = 0;
    for (const model of this.models.values()) {
      if (model.info?.size) {
        totalSize += model.info.size;
      }
    }

    return {
      totalModels: this.models.size,
      loadedModel: this.getCurrentModel()?.id || null,
      totalSize,
    };
  }

  /**
   * 销毁管理器
   */
  async dispose(): Promise<void> {
    await this.localModelService.dispose();
    this.removeAllListeners();
  }
}

// 单例实例
let instance: ModelManager | null = null;

export function getModelManager(options?: ModelManagerOptions): ModelManager {
  if (!instance) {
    instance = new ModelManager(options);
  }
  return instance;
}

export function resetModelManager(): void {
  if (instance) {
    instance.dispose();
    instance = null;
  }
}
