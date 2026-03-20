/**
 * LocalModelService.test.ts
 * LocalModelService 单元测试
 */

import { LocalModelService } from '../src/services/LocalModelService';
import * as fs from 'fs';
import * as path from 'path';
import { ILogger } from '../src/utils/logger';

// Mock logger
const mockLogger: ILogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

describe('LocalModelService', () => {
  let service: LocalModelService;
  const testModelDir = path.join(__dirname, 'test-models');

  beforeEach(() => {
    service = new LocalModelService({ logger: mockLogger });
    
    // Create test model directory
    if (!fs.existsSync(testModelDir)) {
      fs.mkdirSync(testModelDir, { recursive: true });
    }
  });

  afterEach(async () => {
    await service.dispose();
    
    // Clean up test directory
    if (fs.existsSync(testModelDir)) {
      fs.rmSync(testModelDir, { recursive: true });
    }
    
    jest.clearAllMocks();
  });

  describe('formatFileSize', () => {
    it('should format bytes correctly', () => {
      expect(LocalModelService.formatFileSize(0)).toBe('0.00 B');
      expect(LocalModelService.formatFileSize(1024)).toBe('1.00 KB');
      expect(LocalModelService.formatFileSize(1024 * 1024)).toBe('1.00 MB');
      expect(LocalModelService.formatFileSize(1024 * 1024 * 1024)).toBe('1.00 GB');
    });

    it('should handle decimal values', () => {
      expect(LocalModelService.formatFileSize(1536)).toBe('1.50 KB');
      expect(LocalModelService.formatFileSize(2560)).toBe('2.50 KB');
    });
  });

  describe('isModelLoaded', () => {
    it('should return false when no model is loaded', () => {
      expect(service.isModelLoaded()).toBe(false);
    });

    it('should return false after initialization', () => {
      const newService = new LocalModelService();
      expect(newService.isModelLoaded()).toBe(false);
      newService.dispose();
    });
  });

  describe('getLoadedModelPath', () => {
    it('should return null when no model is loaded', () => {
      expect(service.getLoadedModelPath()).toBeNull();
    });
  });

  describe('getModelInfo', () => {
    it('should return null when no model is loaded', () => {
      expect(service.getModelInfo()).toBeNull();
    });
  });

  describe('scanModelDirectory', () => {
    it('should return empty array for non-existent directory', async () => {
      const result = await service.scanModelDirectory('/non-existent-path');
      expect(result).toEqual([]);
    });

    it('should scan directory and find .gguf files', async () => {
      // Create test .gguf files
      const model1Path = path.join(testModelDir, 'model1.gguf');
      const model2Path = path.join(testModelDir, 'model2.gguf');
      const nonModelPath = path.join(testModelDir, 'readme.txt');
      
      fs.writeFileSync(model1Path, 'test content 1');
      fs.writeFileSync(model2Path, 'test content 2');
      fs.writeFileSync(nonModelPath, 'not a model');

      const result = await service.scanModelDirectory(testModelDir);
      
      expect(result).toHaveLength(2);
      expect(result.map(m => m.name)).toContain('model1.gguf');
      expect(result.map(m => m.name)).toContain('model2.gguf');
      expect(result.map(m => m.name)).not.toContain('readme.txt');
    });

    it('should mark loaded model correctly', async () => {
      // This test would require an actual model file
      // For now, just verify the structure
      const modelPath = path.join(testModelDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test');

      const result = await service.scanModelDirectory(testModelDir);
      
      expect(result[0].loaded).toBe(false);
      expect(result[0].id).toBe('test');
      expect(result[0].name).toBe('test.gguf');
    });
  });

  describe('loadModel', () => {
    it('should throw error for non-existent model file', async () => {
      const nonExistentPath = '/path/to/non-existent-model.gguf';
      
      await expect(service.loadModel(nonExistentPath)).rejects.toThrow(
        'Model file not found'
      );
    });

    it('should throw error when already loading', async () => {
      const modelPath = path.join(testModelDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'invalid model content');

      // Start loading (will fail but sets isLoading to true temporarily)
      const loadPromise = service.loadModel(modelPath);
      
      // Try to load again while first is in progress
      await expect(service.loadModel(modelPath)).rejects.toThrow(
        'Model is already loading'
      );

      // Wait for first load to complete (and fail)
      try {
        await loadPromise;
      } catch (e) {
        // Expected to fail with invalid model
      }
    });

    it('should emit loading event', async () => {
      const modelPath = path.join(testModelDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test');
      
      const loadingHandler = jest.fn();
      service.on('loading', loadingHandler);

      try {
        await service.loadModel(modelPath);
      } catch (e) {
        // Expected to fail with invalid model format
      }

      expect(loadingHandler).toHaveBeenCalledWith({ path: modelPath });
    });
  });

  describe('inference', () => {
    it('should throw error when model is not loaded', async () => {
      await expect(service.inference('test prompt')).rejects.toThrow(
        'Model not loaded'
      );
    });
  });

  describe('streamInference', () => {
    it('should throw error when model is not loaded', async () => {
      const generator = service.streamInference('test prompt');
      
      await expect(generator.next()).rejects.toThrow(
        'Model not loaded'
      );
    });
  });

  describe('unloadModel', () => {
    it('should not throw when no model is loaded', async () => {
      await expect(service.unloadModel()).resolves.not.toThrow();
    });

    it('should emit unloaded event', async () => {
      const unloadedHandler = jest.fn();
      service.on('unloaded', unloadedHandler);

      await service.unloadModel();

      expect(unloadedHandler).toHaveBeenCalled();
    });
  });

  describe('dispose', () => {
    it('should clean up resources', async () => {
      const unloadedHandler = jest.fn();
      service.on('unloaded', unloadedHandler);

      await service.dispose();

      expect(unloadedHandler).toHaveBeenCalled();
      expect(service.isModelLoaded()).toBe(false);
    });

    it('should remove all listeners', async () => {
      const handler = jest.fn();
      service.on('test', handler);
      
      await service.dispose();

      // After dispose, no listeners should remain
      expect(service.listenerCount('test')).toBe(0);
    });
  });

  describe('EventEmitter functionality', () => {
    it('should support event listeners', () => {
      const handler = jest.fn();
      service.on('test', handler);
      
      service.emit('test', { data: 'value' });
      
      expect(handler).toHaveBeenCalledWith({ data: 'value' });
    });

    it('should support once listeners', () => {
      const handler = jest.fn();
      service.once('test', handler);
      
      service.emit('test', { data: '1' });
      service.emit('test', { data: '2' });
      
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith({ data: '1' });
    });
  });
});
