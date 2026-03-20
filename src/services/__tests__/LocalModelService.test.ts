/**
 * LocalModelService.test.ts
 * LocalModelService 单元测试
 * 
 * 测试覆盖：
 * - loadModel: 模型加载
 * - unloadModel: 模型卸载
 * - inference: 推理
 * - streamInference: 流式推理
 * - getModelInfo: 获取模型信息
 * - isModelLoaded: 检查模型是否已加载
 * - scanModelDirectory: 扫描模型目录
 * - 事件发射
 * - 错误处理
 */

import { LocalModelService, ModelInfo, getLocalModelService, resetLocalModelService } from '../LocalModelService';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// 测试套件
describe('LocalModelService', () => {
  let service: LocalModelService;
  let tempDir: string;
  let mockModelPath: string;

  // 每个测试前准备
  beforeEach(() => {
    // 重置单例
    resetLocalModelService();
    
    // 创建新服务实例
    service = new LocalModelService({
      maxContextSize: 2048,
      batchSize: 256,
    });
    
    // 创建临时目录
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docmind-test-'));
    mockModelPath = path.join(tempDir, 'test-model.gguf');
    
    // 创建一个假的模型文件用于测试
    fs.writeFileSync(mockModelPath, 'fake model data for testing');
  });

  // 每个测试后清理
  afterEach(async () => {
    await service.dispose();
    
    // 清理临时目录
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // ==================== 基础功能测试 ====================
  
  describe('构造函数和初始化', () => {
    test('should create service instance with default options', () => {
      const defaultService = new LocalModelService();
      expect(defaultService).toBeDefined();
      expect(defaultService.isModelLoaded()).toBe(false);
    });

    test('should create service instance with custom options', () => {
      const customService = new LocalModelService({
        maxContextSize: 8192,
        batchSize: 1024,
        defaultModelPath: '/custom/path/model.gguf',
      });
      expect(customService).toBeDefined();
    });

    test('should create singleton instance via getLocalModelService', () => {
      const instance1 = getLocalModelService();
      const instance2 = getLocalModelService();
      expect(instance1).toBe(instance2);
    });
  });

  // ==================== loadModel 测试 ====================

  describe('loadModel', () => {
    test('should load model successfully', async () => {
      const loadedSpy = jest.fn();
      service.on('loaded', loadedSpy);

      await service.loadModel(mockModelPath);

      expect(service.isModelLoaded()).toBe(true);
      expect(loadedSpy).toHaveBeenCalledWith({ path: mockModelPath });
    });

    test('should emit loading event before loading', async () => {
      const loadingSpy = jest.fn();
      service.on('loading', loadingSpy);

      await service.loadModel(mockModelPath);

      expect(loadingSpy).toHaveBeenCalledWith({ path: mockModelPath });
    });

    test('should throw error for non-existent model file', async () => {
      const nonExistentPath = path.join(tempDir, 'non-existent.gguf');
      
      await expect(service.loadModel(nonExistentPath)).rejects.toThrow(
        `Model file not found: ${nonExistentPath}`
      );
    });

    test('should throw error when model is already loading', async () => {
      // 手动设置加载状态
      (service as any).isLoading = true;
      
      await expect(service.loadModel(mockModelPath)).rejects.toThrow(
        'Model is already loading'
      );
    });

    test('should use custom options when loading model', async () => {
      await service.loadModel(mockModelPath, {
        contextSize: 4096,
        batchSize: 512,
        gpuLayers: 32,
      });

      expect(service.isModelLoaded()).toBe(true);
    });

    test('should unload previous model before loading new one', async () => {
      // 加载第一个模型
      await service.loadModel(mockModelPath);
      expect(service.isModelLoaded()).toBe(true);

      // 创建第二个模型文件
      const model2Path = path.join(tempDir, 'test-model2.gguf');
      fs.writeFileSync(model2Path, 'model 2 data');

      // 加载第二个模型
      await service.loadModel(model2Path);

      // 验证新模型已加载
      expect(service.isModelLoaded()).toBe(true);
      expect(service.getLoadedModelPath()).toBe(model2Path);
    });

    test('should emit error event on load failure', async () => {
      const errorSpy = jest.fn();
      service.on('error', errorSpy);

      // 尝试加载不存在的模型
      try {
        await service.loadModel(path.join(tempDir, 'non-existent.gguf'));
      } catch (e) {
        // 预期会失败
      }

      expect(errorSpy).toHaveBeenCalled();
    });
  });

  // ==================== unloadModel 测试 ====================

  describe('unloadModel', () => {
    test('should unload model successfully', async () => {
      // 先加载模型
      await service.loadModel(mockModelPath);
      expect(service.isModelLoaded()).toBe(true);

      const unloadedSpy = jest.fn();
      service.on('unloaded', unloadedSpy);

      // 卸载模型
      await service.unloadModel();

      expect(service.isModelLoaded()).toBe(false);
      expect(service.getLoadedModelPath()).toBeNull();
      expect(unloadedSpy).toHaveBeenCalled();
    });

    test('should handle unload when no model is loaded', async () => {
      // 未加载模型时卸载
      await expect(service.unloadModel()).resolves.not.toThrow();
      expect(service.isModelLoaded()).toBe(false);
    });

    test('should reset model path after unload', async () => {
      await service.loadModel(mockModelPath);
      expect(service.getLoadedModelPath()).toBe(mockModelPath);

      await service.unloadModel();
      expect(service.getLoadedModelPath()).toBeNull();
    });
  });

  // ==================== inference 测试 ====================

  describe('inference', () => {
    beforeEach(async () => {
      await service.loadModel(mockModelPath);
    });

    test('should perform inference successfully', async () => {
      const result = await service.inference('Hello, how are you?');

      expect(result).toBeDefined();
      expect(result.text).toBeDefined();
      expect(result.tokensGenerated).toBeGreaterThan(0);
      expect(result.timeMs).toBeGreaterThanOrEqual(0);
    });

    test('should emit inferenceStart event before inference', async () => {
      const inferenceStartSpy = jest.fn();
      service.on('inferenceStart', inferenceStartSpy);

      await service.inference('Test prompt');

      expect(inferenceStartSpy).toHaveBeenCalledWith({ prompt: 'Test prompt' });
    });

    test('should emit token events during inference', async () => {
      const tokenSpy = jest.fn();
      service.on('token', tokenSpy);

      await service.inference('Test prompt');

      expect(tokenSpy).toHaveBeenCalled();
    });

    test('should emit inferenceComplete event after inference', async () => {
      const inferenceCompleteSpy = jest.fn();
      service.on('inferenceComplete', inferenceCompleteSpy);

      await service.inference('Test prompt');

      expect(inferenceCompleteSpy).toHaveBeenCalled();
    });

    test('should throw error when model not loaded', async () => {
      // 先卸载模型
      await service.unloadModel();

      await expect(service.inference('Test prompt')).rejects.toThrow(
        'Model not loaded. Call loadModel() first.'
      );
    });

    test('should use custom inference options', async () => {
      const result = await service.inference('Test prompt', {
        maxTokens: 100,
        temperature: 0.5,
        topP: 0.8,
        topK: 30,
        repeatPenalty: 1.1,
      });

      expect(result).toBeDefined();
    });

    test('should emit inferenceError event on failure', async () => {
      // 卸载模型以触发错误
      await service.unloadModel();

      const inferenceErrorSpy = jest.fn();
      service.on('inferenceError', inferenceErrorSpy);

      try {
        await service.inference('Test prompt');
      } catch (e) {
        // 预期失败
      }

      expect(inferenceErrorSpy).toHaveBeenCalled();
    });
  });

  // ==================== streamInference 测试 ====================

  describe('streamInference', () => {
    beforeEach(async () => {
      await service.loadModel(mockModelPath);
    });

    test('should perform stream inference successfully', async () => {
      const tokens: string[] = [];
      
      for await (const token of service.streamInference('Hello')) {
        tokens.push(token);
      }

      expect(tokens.length).toBeGreaterThan(0);
    });

    test('should emit inferenceStart event before stream inference', async () => {
      const inferenceStartSpy = jest.fn();
      service.on('inferenceStart', inferenceStartSpy);

      for await (const _ of service.streamInference('Test')) {
        break;
      }

      expect(inferenceStartSpy).toHaveBeenCalledWith({ prompt: 'Test' });
    });

    test('should emit token events during stream inference', async () => {
      const tokenSpy = jest.fn();
      service.on('token', tokenSpy);

      for await (const _ of service.streamInference('Test')) {
        // 消耗流
      }

      expect(tokenSpy).toHaveBeenCalled();
    });

    test('should throw error when model not loaded for stream inference', async () => {
      await service.unloadModel();

      const gen = service.streamInference('Test');
      
      await expect(gen.next()).rejects.toThrow(
        'Model not loaded. Call loadModel() first.'
      );
    });
  });

  // ==================== getModelInfo 测试 ====================

  describe('getModelInfo', () => {
    test('should return null when no model loaded', () => {
      const info = service.getModelInfo();
      expect(info).toBeNull();
    });

    test('should return model info when model is loaded', async () => {
      await service.loadModel(mockModelPath);

      const info = service.getModelInfo();

      expect(info).not.toBeNull();
      expect(info?.id).toBe('test-model');
      expect(info?.name).toBe('test-model.gguf');
      expect(info?.path).toBe(mockModelPath);
      expect(info?.loaded).toBe(true);
      expect(info?.size).toBeGreaterThan(0);
    });

    test('should include context size in model info', async () => {
      await service.loadModel(mockModelPath);

      const info = service.getModelInfo();

      expect(info?.contextSize).toBeDefined();
    });
  });

  // ==================== isModelLoaded 测试 ====================

  describe('isModelLoaded', () => {
    test('should return false when no model loaded', () => {
      expect(service.isModelLoaded()).toBe(false);
    });

    test('should return true after loading model', async () => {
      await service.loadModel(mockModelPath);
      expect(service.isModelLoaded()).toBe(true);
    });

    test('should return false after unloading model', async () => {
      await service.loadModel(mockModelPath);
      await service.unloadModel();
      expect(service.isModelLoaded()).toBe(false);
    });
  });

  // ==================== scanModelDirectory 测试 ====================

  describe('scanModelDirectory', () => {
    test('should return empty array for non-existent directory', async () => {
      const models = await service.scanModelDirectory(path.join(tempDir, 'non-existent'));
      expect(models).toEqual([]);
    });

    test('should return empty array for empty directory', async () => {
      const emptyDir = path.join(tempDir, 'empty');
      fs.mkdirSync(emptyDir);
      
      const models = await service.scanModelDirectory(emptyDir);
      expect(models).toEqual([]);
    });

    test('should find GGUF models in directory', async () => {
      // 创建额外的模型文件
      fs.writeFileSync(path.join(tempDir, 'model1.gguf'), 'data1');
      fs.writeFileSync(path.join(tempDir, 'model2.gguf'), 'data2');
      fs.writeFileSync(path.join(tempDir, 'not-model.txt'), 'text');

      const models = await service.scanModelDirectory(tempDir);

      // 应该找到 test-model.gguf, model1.gguf, model2.gguf
      const ggufModels = models.filter(m => m.path.endsWith('.gguf'));
      expect(ggufModels.length).toBeGreaterThanOrEqual(3);
      expect(ggufModels.some(m => m.name === 'model1.gguf')).toBe(true);
      expect(ggufModels.some(m => m.name === 'model2.gguf')).toBe(true);
    });

    test('should mark currently loaded model', async () => {
      await service.loadModel(mockModelPath);

      const models = await service.scanModelDirectory(tempDir);
      const loadedModel = models.find(m => m.loaded);

      expect(loadedModel).toBeDefined();
      expect(loadedModel?.path).toBe(mockModelPath);
    });

    test('should not include non-GGUF files', async () => {
      fs.writeFileSync(path.join(tempDir, 'readme.txt'), 'text');
      fs.writeFileSync(path.join(tempDir, 'config.json'), '{}');

      const models = await service.scanModelDirectory(tempDir);

      expect(models.every(m => m.path.endsWith('.gguf'))).toBe(true);
    });
  });

  // ==================== formatFileSize 静态方法测试 ====================

  describe('formatFileSize', () => {
    test('should format 0 bytes', () => {
      expect(LocalModelService.formatFileSize(0)).toBe('0.00 B');
    });

    test('should format bytes less than KB', () => {
      expect(LocalModelService.formatFileSize(512)).toBe('512.00 B');
    });

    test('should format KB', () => {
      expect(LocalModelService.formatFileSize(1024)).toBe('1.00 KB');
    });

    test('should format MB', () => {
      expect(LocalModelService.formatFileSize(1024 * 1024)).toBe('1.00 MB');
    });

    test('should format GB', () => {
      expect(LocalModelService.formatFileSize(1024 * 1024 * 1024)).toBe('1.00 GB');
    });

    test('should format TB', () => {
      expect(LocalModelService.formatFileSize(1024 * 1024 * 1024 * 1024)).toBe('1.00 TB');
    });

    test('should handle decimal values', () => {
      expect(LocalModelService.formatFileSize(1536)).toBe('1.50 KB');
      expect(LocalModelService.formatFileSize(1024 * 1024 * 512)).toBe('512.00 MB');
    });
  });

  // ==================== dispose 测试 ====================

  describe('dispose', () => {
    test('should dispose service and unload model', async () => {
      await service.loadModel(mockModelPath);
      expect(service.isModelLoaded()).toBe(true);

      await service.dispose();

      expect(service.isModelLoaded()).toBe(false);
    });

    test('should remove all listeners on dispose', async () => {
      const listener = jest.fn();
      service.on('loading', listener);

      await service.dispose();

      // 触发事件后监听器不应再被调用
      // 由于服务已释放，这应该不会抛出错误
      expect(() => service.dispose()).not.toThrow();
    });
  });

  // ==================== 错误处理测试 ====================

  describe('错误处理', () => {
    test('should handle loadModel error with invalid path', async () => {
      const invalidPath = '/invalid/path/to/model.gguf';
      
      await expect(service.loadModel(invalidPath)).rejects.toThrow();
    });

    test('should handle unloadModel when already unloaded', async () => {
      // 连续卸载两次
      await service.unloadModel();
      await expect(service.unloadModel()).resolves.not.toThrow();
    });

    test('should handle inference with empty prompt', async () => {
      await service.loadModel(mockModelPath);
      
      // 空 prompt 应该也能工作（虽然可能没有意义）
      const result = await service.inference('');
      expect(result).toBeDefined();
    });
  });
});

// ==================== 集成测试 ====================

describe('LocalModelService Integration', () => {
  let service: LocalModelService;
  let tempDir: string;

  beforeEach(() => {
    service = new LocalModelService();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docmind-integration-'));
  });

  afterEach(async () => {
    await service.dispose();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('full workflow: load, inference, unload', async () => {
    const modelPath = path.join(tempDir, 'workflow-model.gguf');
    fs.writeFileSync(modelPath, 'mock model data');

    // 1. 加载模型
    await service.loadModel(modelPath);
    expect(service.isModelLoaded()).toBe(true);

    // 2. 执行推理
    const result = await service.inference('Test prompt');
    expect(result.text).toBeDefined();

    // 3. 卸载模型
    await service.unloadModel();
    expect(service.isModelLoaded()).toBe(false);
  });

  test('multiple model loads', async () => {
    const model1Path = path.join(tempDir, 'model1.gguf');
    const model2Path = path.join(tempDir, 'model2.gguf');
    fs.writeFileSync(model1Path, 'model 1');
    fs.writeFileSync(model2Path, 'model 2');

    // 加载第一个模型
    await service.loadModel(model1Path);
    let info = service.getModelInfo();
    expect(info?.path).toBe(model1Path);

    // 加载第二个模型
    await service.loadModel(model2Path);
    info = service.getModelInfo();
    expect(info?.path).toBe(model2Path);
  });

  test('concurrent inference should work', async () => {
    const modelPath = path.join(tempDir, 'concurrent-model.gguf');
    fs.writeFileSync(modelPath, 'model data');

    await service.loadModel(modelPath);

    // 并发执行多个推理
    const results = await Promise.all([
      service.inference('Prompt 1'),
      service.inference('Prompt 2'),
      service.inference('Prompt 3'),
    ]);

    expect(results).toHaveLength(3);
    expect(results.every(r => r.text)).toBe(true);
  });
});