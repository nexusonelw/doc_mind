/**
 * Settings Service - 设置管理服务
 * 使用数据库存储设置
 */
import { app, ipcMain } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'
import log from 'electron-log/main'
import { DatabaseService } from './databaseService'

export interface Provider {
  id: string
  name: string
  apiUrl: string
  defaultModel?: string
}

export interface Settings {
  // 大模型设置
  provider: string
  apiUrl: string
  apiKey: string
  model: string
  temperature: number
  maxTokens: number

  // 自定义服务商
  providers: Provider[]

  // 向量模型设置
  embeddingModel: string
  embeddingProvider: string
  embeddingApiUrl: string
  embeddingDimension: number

  // OCR设置
  ocrMode: string
  ocrTemperature: number
  ocrRepeatPenalty: number
  ocrCachePrompt: boolean
  ocrContextSize: number
  ocrRenderDpi: number
  ocrParallelSlots: number
  ocrTimeout: number
  officePath: string

  // UI设置
  theme: 'light' | 'dark' | 'auto'
  language: string

  // 高级设置
  systemPrompt: string
  contextWindow: number
}

const DEFAULT_PROVIDERS: Provider[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    apiUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    apiUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-haiku-20240307'
  },
  {
    id: 'azure',
    name: 'Azure OpenAI',
    apiUrl: 'https://{resource}.openai.azure.com/openai',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'ollama',
    name: 'Ollama',
    apiUrl: 'http://localhost:11434',
    defaultModel: 'llama3.2'
  },
  {
    id: 'zhipu',
    name: '智谱AI',
    apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash'
  },
  {
    id: 'custom',
    name: '自定义',
    apiUrl: '',
    defaultModel: ''
  }
]

const DEFAULT_SETTINGS: Settings = {
  provider: 'zhipu',
  apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
  apiKey: '',
  model: 'glm-4-flash',
  temperature: 0.7,
  maxTokens: 4096,
  providers: [],
  embeddingModel: 'qwen3-embedding:0.6b',
  embeddingProvider: 'ollama',
  embeddingApiUrl: 'http://localhost:11434',
  embeddingDimension: 1024,
  ocrMode: 'local',
  ocrTemperature: 0.0,
  ocrRepeatPenalty: 3.0,
  ocrCachePrompt: false,
  ocrContextSize: 8192,
  ocrRenderDpi: 400,
  ocrParallelSlots: 1,
  ocrTimeout: 300,
  officePath: '',
  theme: 'light',
  language: 'zh-CN',
  systemPrompt: '你是一个专业的文档问答助手，请根据提供的文档内容回答用户的问题。',
  contextWindow: 10
}

class SettingsService {
  private static instance: SettingsService
  private settings: Settings

  private constructor() {
    this.settings = { ...DEFAULT_SETTINGS }
  }

  public static getInstance(): SettingsService {
    if (!SettingsService.instance) {
      SettingsService.instance = new SettingsService()
    }
    return SettingsService.instance
  }

  /**
   * 初始化设置服务
   * 注意：IPC处理器已在ipc.ts中注册，这里不再重复注册
   */
  public async initialize(): Promise<void> {
    log.info('Initializing settings service...')
    
    // 确保数据目录存在
    const dataDir = join(app.getPath('userData'), 'data')
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true })
    }
    
    // 加载设置
    this.settings = this.loadSettings()
    
    // IPC handlers are registered in ipc.ts
    
    log.info('Settings service initialized')
  }

  /**
   * 预留的IPC处理器注册方法（已废弃，使用ipc.ts中的处理器）
   * @deprecated
   */
  private registerIpcHandlers(): void {
    // Handlers are now registered in ipc.ts to avoid duplicate registration
  }

  private loadSettings(): Settings {
    try {
      const db = DatabaseService.getInstance()
      const dbSettings = db.getAllSettings()
      
      if (Object.keys(dbSettings).length > 0) {
        return {
          provider: dbSettings['llm.provider'] || DEFAULT_SETTINGS.provider,
          apiUrl: dbSettings['llm.apiUrl'] || DEFAULT_SETTINGS.apiUrl,
          apiKey: dbSettings['llm.apiKey'] || DEFAULT_SETTINGS.apiKey,
          model: dbSettings['llm.model'] || DEFAULT_SETTINGS.model,
          temperature: parseFloat(dbSettings['llm.temperature'] || String(DEFAULT_SETTINGS.temperature)),
          maxTokens: parseInt(dbSettings['llm.maxTokens'] || String(DEFAULT_SETTINGS.maxTokens)),
          providers: [],
          embeddingModel: dbSettings['embedding.model'] || DEFAULT_SETTINGS.embeddingModel,
          embeddingProvider: dbSettings['embedding.provider'] || DEFAULT_SETTINGS.embeddingProvider,
          embeddingApiUrl: dbSettings['embedding.apiUrl'] || DEFAULT_SETTINGS.embeddingApiUrl,
          embeddingDimension: DEFAULT_SETTINGS.embeddingDimension,
          ocrMode: dbSettings['ocr.mode'] || DEFAULT_SETTINGS.ocrMode,
          ocrTemperature: parseFloat(dbSettings['ocr.temperature'] || String(DEFAULT_SETTINGS.ocrTemperature)),
          ocrRepeatPenalty: parseFloat(dbSettings['ocr.repeatPenalty'] || String(DEFAULT_SETTINGS.ocrRepeatPenalty)),
          ocrCachePrompt: dbSettings['ocr.cachePrompt'] === 'true',
          ocrContextSize: parseInt(dbSettings['ocr.contextSize'] || String(DEFAULT_SETTINGS.ocrContextSize)),
          ocrRenderDpi: parseInt(dbSettings['ocr.renderDpi'] || String(DEFAULT_SETTINGS.ocrRenderDpi)),
          ocrParallelSlots: parseInt(dbSettings['ocr.parallelSlots'] || String(DEFAULT_SETTINGS.ocrParallelSlots)),
          ocrTimeout: parseInt(dbSettings['ocr.timeout'] || String(DEFAULT_SETTINGS.ocrTimeout)),
          officePath: dbSettings['ocr.officePath'] || DEFAULT_SETTINGS.officePath,
          theme: (dbSettings['ui.theme'] as Settings['theme']) || DEFAULT_SETTINGS.theme,
          language: dbSettings['ui.language'] || DEFAULT_SETTINGS.language,
          systemPrompt: dbSettings['advanced.systemPrompt'] || DEFAULT_SETTINGS.systemPrompt,
          contextWindow: parseInt(dbSettings['advanced.contextWindow'] || String(DEFAULT_SETTINGS.contextWindow))
        }
      }
    } catch (error) {
      log.error('Failed to load settings from database:', error)
    }
    
    return { ...DEFAULT_SETTINGS }
  }

  public getSettings(): Settings {
    return { ...this.settings }
  }

  public setSettings(newSettings: Partial<Settings>): Settings {
    this.settings = { ...this.settings, ...newSettings }
    this.saveSettings()
    return this.settings
  }

  private saveSettings(): void {
    try {
      const db = DatabaseService.getInstance()
      
      const settingsMap: Record<string, string> = {
        'llm.provider': this.settings.provider,
        'llm.apiUrl': this.settings.apiUrl,
        'llm.apiKey': this.settings.apiKey,
        'llm.model': this.settings.model,
        'llm.temperature': String(this.settings.temperature),
        'llm.maxTokens': String(this.settings.maxTokens),
        'embedding.model': this.settings.embeddingModel,
        'embedding.provider': this.settings.embeddingProvider,
        'embedding.apiUrl': this.settings.embeddingApiUrl,
        'ocr.mode': this.settings.ocrMode,
        'ocr.temperature': String(this.settings.ocrTemperature),
        'ocr.repeatPenalty': String(this.settings.ocrRepeatPenalty),
        'ocr.cachePrompt': String(this.settings.ocrCachePrompt),
        'ocr.contextSize': String(this.settings.ocrContextSize),
        'ocr.renderDpi': String(this.settings.ocrRenderDpi),
        'ocr.parallelSlots': String(this.settings.ocrParallelSlots),
        'ocr.timeout': String(this.settings.ocrTimeout),
        'ocr.officePath': this.settings.officePath,
        'ui.theme': this.settings.theme,
        'ui.language': this.settings.language,
        'advanced.systemPrompt': this.settings.systemPrompt,
        'advanced.contextWindow': String(this.settings.contextWindow)
      }
      
      db.setSettings(settingsMap)
      log.info('Settings saved to database successfully')
    } catch (error) {
      log.error('Failed to save settings to database:', error)
    }
  }

  public getProviders(): Provider[] {
    return [...DEFAULT_PROVIDERS]
  }

  public getProvider(providerId: string): Provider | undefined {
    return DEFAULT_PROVIDERS.find(p => p.id === providerId)
  }
}

export { SettingsService }
