/**
 * LocalModelService.test.ts
 * 本地模型服务的单元测试
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LocalModelService, ModelInfo } from '../src/services/LocalModelService';
import * as fs from 'fs';
import * as path from 'path';

// Mock node-llama-cpp
vi.mock('node-llama-cpp', () => ({
  LlamaModel: vi.fn().mockImplementation(() => ({
    createContext: vi.fn().mockResolvedValue({
      getSequence: vi.fn().mockReturnValue({}),
      dispose: vi.fn().mockResolvedValue(undefined),
    }),
    dispose: vi.fn().mockResolvedValue(undefined),
  })),
  LlamaContext: vi.fn(),
  LlamaChatSession: vi.fn().mockImplementation(() => ({
    prompt: vi.fn().mockResolvedValue('Test response'),
  })),
}));

// Mock fs
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  statSync: vi.fn().mockReturnValue({
    size: 1024 * 1024 * 100, // 100MB
  }),
  readdirSync: vi.fn(),
}));

describe('LocalModelService', () => {
  let service: LocalModelService;

  beforeEach(() => {
    service = new LocalModelService({
      maxContextSize: 4096,
      batchSize: 512,
    });
  });

  afterEach(async () => {
    await service.dispose();
    vi.clearAllMocks();
  });

  describe('Initialization', () => {
    it('should create service with default options', () => {
      const defaultService = new LocalModelService();
      expect(defaultService).toBeDefined();
      expect(defaultService.isModelLoaded()).toBe(false);
    });

    it('should create service with custom options', () => {
      const customService = new LocalModelService({
        maxContextSize: 8192,
        batchSize: 1024,
        defaultModelPath: '/path/to/model.gguf',
      });
      expect(customService).toBeDefined();
    });
  });

  describe('Model Loading', () => {
    it('should throw error when model file does not exist', async () => {
      const fsMock = vi.mocked(fs);
      fsMock.existsSync.mockReturnValue(false);

      await expect(service.loadModel('/nonexistent/model.gguf'))
        .rejects.toThrow('Model file not found');
    });

    it('should throw error when model is already loading', async () => {
      const fsMock = vi.mocked(fs);
      fsMock.existsSync.mockReturnValue(true);

      // Start loading
      const loadPromise = service.loadModel('/path/to/model.gguf');
      
      // Try to load again while loading
      await expect(service.loadModel('/path/to/another.gguf'))
        .rejects.toThrow('Model is already loading');
      
      // Wait for first load to complete
      await loadPromise;
    });

    it('should emit loading event when starting to load', async () => {
      const fsMock = vi.mocked(fs);
      fsMock.existsSync.mockReturnValue(true);

      const loadingSpy = vi.fn();
      service.on('loading', loadingSpy);

      await service.loadModel('/path/to/model.gguf');

      expect(loadingSpy).toHaveBeenCalledWith({ path: '/path/to/model.gguf' });
    });
  });

  describe('Model Status', () => {
    it('should return false when no model is loaded', () => {
      expect(service.isModelLoaded()).toBe(false);
    });

    it('should return null for model info when no model is loaded', () => {
      expect(service.getModelInfo()).toBeNull();
    });

    it('should return null for loaded model path when no model is loaded', () => {
      expect(service.getLoadedModelPath()).toBeNull();
    });
  });

  describe('Model Scanning', () => {
    it('should return empty array for non-existent directory', async () => {
      const fsMock = vi.mocked(fs);
      fsMock.existsSync.mockReturnValue(false);

      const models = await service.scanModelDirectory('/nonexistent');
      expect(models).toEqual([]);
    });

    it('should scan directory and find GGUF files', async () => {
      const fsMock = vi.mocked(fs);
      fsMock.existsSync.mockReturnValue(true);
      fsMock.readdirSync.mockReturnValue([
        { name: 'model1.gguf', isFile: () => true, isDirectory: () => false },
        { name: 'model2.gguf', isFile: () => true, isDirectory: () => false },
        { name: 'readme.txt', isFile: () => true, isDirectory: () => false },
        { name: 'folder', isFile: () => false, isDirectory: () => true },
      ] as any);

      const models = await service.scanModelDirectory('/models');
      
      expect(models).toHaveLength(2);
      expect(models[0].name).toBe('model1.gguf');
      expect(models[1].name).toBe('model2.gguf');
    });
  });

  describe('Utility Functions', () => {
    it('should format file sizes correctly', () => {
      expect(LocalModelService.formatFileSize(512)).toBe('512.00 B');
      expect(LocalModelService.formatFileSize(1024)).toBe('1.00 KB');
      expect(LocalModelService.formatFileSize(1024 * 1024)).toBe('1.00 MB');
      expect(LocalModelService.formatFileSize(1024 * 1024 * 1024)).toBe('1.00 GB');
    });
  });

  describe('Events', () => {
    it('should emit events', () => {
      const listener = vi.fn();
      service.on('test', listener);
      service.emit('test', { data: 'value' });
      expect(listener).toHaveBeenCalledWith({ data: 'value' });
    });
  });
});
