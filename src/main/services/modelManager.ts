import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readdirSync } from 'fs'
import log from 'electron-log/main'

export interface ModelStatus {
  ocr: {
    available: boolean
    loading: boolean
    progress: number
    error?: string
  }
  embedding: {
    available: boolean
    loading: boolean
    modelName?: string
    error?: string
  }
  llm: {
    available: boolean
    provider?: string
    model?: string
    error?: string
  }
}

class ModelManager {
  private static instance: ModelManager
  private status: ModelStatus = {
    ocr: { available: false, loading: false, progress: 0 },
    embedding: { available: false, loading: false },
    llm: { available: false }
  }
  private modelsDir: string

  private constructor() {
    this.modelsDir = join(app.getPath('userData'), 'models')
    this.ensureModelsDir()
  }

  public static getInstance(): ModelManager {
    if (!ModelManager.instance) {
      ModelManager.instance = new ModelManager()
    }
    return ModelManager.instance
  }

  private ensureModelsDir(): void {
    if (!existsSync(this.modelsDir)) {
      mkdirSync(this.modelsDir, { recursive: true })
      log.info(`Created models directory: ${this.modelsDir}`)
    }
  }

  public getModelsDir(): string {
    return this.modelsDir
  }

  public async initialize(): Promise<void> {
    log.info('Initializing ModelManager...')
    // 检查模型状态
    await this.checkStatus()
  }

  public async checkStatus(): Promise<ModelStatus> {
    log.info('Checking model status...')
    this.status.ocr.available = false
    this.status.embedding.available = false

    try {
      if (existsSync(this.modelsDir)) {
        const files = readdirSync(this.modelsDir)

        // 检查OCR模型
        this.status.ocr.available = files.some((f: string) => /^PaddleOCR-VL.*\.gguf$/i.test(f))

        // 检查Embedding模型
        this.status.embedding.available = files.some((f: string) => /embedding.*\.gguf$/i.test(f))
      }
    } catch (e) {
      log.error('Failed to read models directory:', e)
    }
    
    log.info('Model status:', this.status)
    return this.status
  }

  public getStatus(): ModelStatus {
    return this.status
  }

  public async downloadOCRModel(): Promise<void> {
    log.info('Downloading PaddleOCR-VL model...')
    this.status.ocr.loading = true
    this.status.ocr.progress = 0

    try {
      // TODO: 实现模型下载逻辑
      // 使用HuggingFace或ModelScope下载模型
      this.status.ocr.available = true
      this.status.ocr.loading = false
      this.status.ocr.progress = 100
    } catch (error) {
      this.status.ocr.error = error instanceof Error ? error.message : 'Unknown error'
      this.status.ocr.loading = false
      throw error
    }
  }

  public async downloadEmbeddingModel(modelName: string = 'qwen3-embedding-0.6b'): Promise<void> {
    log.info(`Downloading embedding model: ${modelName}...`)
    this.status.embedding.loading = true
    this.status.embedding.modelName = modelName

    try {
      // TODO: 实现模型下载逻辑
      // 使用Ollama或直接下载GGUF文件
      this.status.embedding.available = true
      this.status.embedding.loading = false
    } catch (error) {
      this.status.embedding.error = error instanceof Error ? error.message : 'Unknown error'
      this.status.embedding.loading = false
      throw error
    }
  }

  public async loadOCRModel(): Promise<void> {
    log.info('Loading PaddleOCR-VL model...')
    this.status.ocr.loading = true

    try {
      // TODO: 实现模型加载逻辑
      this.status.ocr.available = true
      this.status.ocr.loading = false
    } catch (error) {
      this.status.ocr.error = error instanceof Error ? error.message : 'Unknown error'
      this.status.ocr.loading = false
      throw error
    }
  }

  public async loadEmbeddingModel(): Promise<void> {
    log.info('Loading embedding model...')
    this.status.embedding.loading = true

    try {
      // TODO: 实现模型加载逻辑
      this.status.embedding.available = true
      this.status.embedding.loading = false
    } catch (error) {
      this.status.embedding.error = error instanceof Error ? error.message : 'Unknown error'
      this.status.embedding.loading = false
      throw error
    }
  }

  public updateStatus(partial: Partial<ModelStatus>): void {
    this.status = { ...this.status, ...partial }
  }
}

export { ModelManager }
