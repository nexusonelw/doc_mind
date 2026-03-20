/**
 * ModelManager.test.ts
 * ModelManager 单元测试
 */

import { ModelManager } from '../src/services/ModelManager';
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

describe('ModelManager', () => {
  let manager: ModelManager;
  const testDir = path.join(__dirname, 'test-model-manager');

  beforeEach(() => {
    // Clean up and create test directory
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    manager = new ModelManager({
      logger: mockLogger,
      modelsDir: testDir,
      configPath: path.join(testDir, 'models.json'),
    });
  });

  afterEach(async () => {
    await manager.dispose();
    
    // Clean up test directory
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true });
    }
    
    jest.clearAllMocks();
  });

  describe('initialization', () => {
    it('should create models directory if not exists', () => {
      const newDir = path.join(testDir, 'new-models-dir');
      
      const newManager = new ModelManager({
        logger: mockLogger,
        modelsDir: newDir,
      });

      expect(fs.existsSync(newDir)).toBe(true);
      newManager.dispose();
    });

    it('should load existing config', () => {
      const configPath = path.join(testDir, 'models.json');
      const config = {
        models: [
          {
            id: 'test-model',
            name: 'Test Model',
            path: '/path/to/model.gguf',
            type: 'local',
          },
        ],
      };
      fs.writeFileSync(configPath, JSON.stringify(config));

      const newManager = new ModelManager({
        logger: mockLogger,
        modelsDir: testDir,
        configPath,
      });

      const models = newManager.getAllModels();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('test-model');
      
      newManager.dispose();
    });
  });

  describe('addModel', () => {
    it('should add a model', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      const model = manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      expect(model.id).toBe('test-model');
      expect(manager.getAllModels()).toHaveLength(1);
    });

    it('should throw error for duplicate id', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      expect(() => {
        manager.addModel({
          id: 'test-model',
          name: 'Another Model',
          path: modelPath,
          type: 'local',
        });
      }).toThrow('already exists');
    });

    it('should throw error for non-existent file', () => {
      expect(() => {
        manager.addModel({
          id: 'test-model',
          name: 'Test Model',
          path: '/non-existent/model.gguf',
          type: 'local',
        });
      }).toThrow('Model file not found');
    });

    it('should emit modelAdded event', () => {
      const handler = jest.fn();
      manager.on('modelAdded', handler);

      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      expect(handler).toHaveBeenCalled();
    });
  });

  describe('removeModel', () => {
    it('should remove a model', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      manager.removeModel('test-model');
      expect(manager.getAllModels()).toHaveLength(0);
    });

    it('should throw error for non-existent model', () => {
      expect(() => {
        manager.removeModel('non-existent');
      }).toThrow('not found');
    });

    it('should delete file when deleteFile is true', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      manager.removeModel('test-model', true);
      expect(fs.existsSync(modelPath)).toBe(false);
    });

    it('should emit modelRemoved event', () => {
      const handler = jest.fn();
      manager.on('modelRemoved', handler);

      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      manager.removeModel('test-model');
      expect(handler).toHaveBeenCalledWith('test-model');
    });
  });

  describe('getModel', () => {
    it('should return model by id', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      const model = manager.getModel('test-model');
      expect(model).toBeDefined();
      expect(model?.id).toBe('test-model');
    });

    it('should return undefined for non-existent model', () => {
      const model = manager.getModel('non-existent');
      expect(model).toBeUndefined();
    });
  });

  describe('getAllModels', () => {
    it('should return all models', () => {
      const modelPath1 = path.join(testDir, 'test1.gguf');
      const modelPath2 = path.join(testDir, 'test2.gguf');
      fs.writeFileSync(modelPath1, 'test content 1');
      fs.writeFileSync(modelPath2, 'test content 2');

      manager.addModel({
        id: 'model-1',
        name: 'Model 1',
        path: modelPath1,
        type: 'local',
      });

      manager.addModel({
        id: 'model-2',
        name: 'Model 2',
        path: modelPath2,
        type: 'local',
      });

      const models = manager.getAllModels();
      expect(models).toHaveLength(2);
    });
  });

  describe('scanModels', () => {
    it('should scan directory and find .gguf files', async () => {
      // Create test model files
      fs.writeFileSync(path.join(testDir, 'model1.gguf'), 'content 1');
      fs.writeFileSync(path.join(testDir, 'model2.gguf'), 'content 2');
      fs.writeFileSync(path.join(testDir, 'readme.txt'), 'not a model');

      const models = await manager.scanModels();

      expect(models).toHaveLength(2);
      expect(models.map(m => m.name)).toContain('model1.gguf');
      expect(models.map(m => m.name)).toContain('model2.gguf');
    });

    it('should emit modelsUpdated event', async () => {
      const handler = jest.fn();
      manager.on('modelsUpdated', handler);

      fs.writeFileSync(path.join(testDir, 'model.gguf'), 'content');
      await manager.scanModels();

      expect(handler).toHaveBeenCalled();
    });
  });

  describe('setFavorite', () => {
    it('should set favorite status', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      manager.setFavorite('test-model', true);
      
      const model = manager.getModel('test-model');
      expect(model?.favorite).toBe(true);
    });

    it('should emit modelUpdated event', () => {
      const handler = jest.fn();
      manager.on('modelUpdated', handler);

      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      manager.setFavorite('test-model', true);
      expect(handler).toHaveBeenCalled();
    });
  });

  describe('getStats', () => {
    it('should return correct stats', () => {
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      const stats = manager.getStats();
      
      expect(stats.totalModels).toBe(1);
      expect(stats.loadedModel).toBeNull();
      // totalSize is 0 because model.info is not set during addModel
      expect(stats.totalSize).toBe(0);
    });
  });

  describe('isModelLoaded', () => {
    it('should return false when no model is loaded', () => {
      expect(manager.isModelLoaded()).toBe(false);
    });

    it('should return false for specific model when no model is loaded', () => {
      expect(manager.isModelLoaded('any-model')).toBe(false);
    });
  });

  describe('getCurrentModel', () => {
    it('should return null when no model is loaded', () => {
      expect(manager.getCurrentModel()).toBeNull();
    });
  });

  describe('config persistence', () => {
    it('should save config after adding model', () => {
      const configPath = path.join(testDir, 'models.json');
      
      const modelPath = path.join(testDir, 'test.gguf');
      fs.writeFileSync(modelPath, 'test content');

      manager.addModel({
        id: 'test-model',
        name: 'Test Model',
        path: modelPath,
        type: 'local',
      });

      expect(fs.existsSync(configPath)).toBe(true);
      
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      expect(config.models).toHaveLength(1);
      expect(config.models[0].id).toBe('test-model');
    });
  });

  describe('dispose', () => {
    it('should clean up resources', async () => {
      await manager.dispose();
      expect(manager.getAllModels()).toHaveLength(0);
    });
  });
});
