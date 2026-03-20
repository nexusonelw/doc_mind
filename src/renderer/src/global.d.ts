import { ElectronAPI } from '@electron-toolkit/preload'

interface ModelAPI {
  checkStatus: () => Promise<any>
  downloadModel: (modelType: string) => Promise<any>
  loadModel: (modelType: string) => Promise<any>
  getStatus: () => Promise<any>
  onProgress: (callback: (progress: number) => void) => void
  // 模型下载服务
  download: (url: string) => Promise<any>
  isDownloaded: (filename: string) => Promise<boolean>
  getSize: (filename: string) => Promise<number>
  delete: (filename: string) => Promise<boolean>
  listDownloaded: () => Promise<string[]>
  getModelsDir: () => Promise<string>
  getAvailableModels: () => Promise<any[]>
  getLlamaCppStatus: () => Promise<any>
  ensureLlamaCppInstalled: (forceRebuild?: boolean) => Promise<any>
  getLlamaCppBinaryPath: (binaryName: string) => Promise<string | null>
  onDownloadProgress: (callback: (data: { url: string; progress: unknown }) => void) => void
}

interface OCRAPI {
  parse: (filePath: string, outputDir?: string) => Promise<any>
  parseBatch: (filePaths: string[], outputDir?: string) => Promise<any>
  getProgress: () => Promise<any>
  onProgress: (callback: (progress: number, current: string) => void) => void
  startPureBatch: (filePaths: string[], outputDir: string) => Promise<{ taskId: string }>
  onPureProgress: (callback: (data: any) => void) => void
  stopPureTask: (docId: string) => Promise<{ success: boolean }>
  downloadLibreOffice: (targetDir: string) => Promise<{ success: boolean; path?: string; error?: string }>
  onLibreOfficeProgress: (callback: (progress: number) => void) => void
}

interface EmbeddingAPI {
  generate: (texts: string[]) => Promise<number[][]>
  search: (query: string, projectId: string, topK?: number) => Promise<any>
  index: (projectId: string) => Promise<any>
}

interface ProjectAPI {
  list: () => Promise<any[]>
  create: (name: string, description?: string) => Promise<any>
  delete: (projectId: string) => Promise<boolean>
  get: (projectId: string) => Promise<any>
  update: (projectId: string, data: Record<string, unknown>) => Promise<any>
}

interface DocumentAPI {
  list: (projectId: string) => Promise<any[]>
  add: (projectId: string, filePaths: string[]) => Promise<any[]>
  addOne: (projectId: string, filePath: string) => Promise<any[]>
  addWithOutputDir: (projectId: string, filePaths: string[], outputDir: string) => Promise<any[]>
  delete: (documentId: string) => Promise<boolean>
  batchDelete: (documentIds: string[]) => Promise<{ success: boolean; failed?: string[]; error?: string }>
  getContent: (documentId: string) => Promise<string | null>
  reparse: (documentId: string) => Promise<any>
  stop: (documentId: string) => Promise<any>
  onProcessLog: (callback: (data: {
    projectId: string
    documentId: string | null
    level: 'info' | 'warn' | 'error'
    message: string
    timestamp: string
  }) => void) => void
  onProgress: (callback: (data: {
    documentId: string
    progress: number
    total: number
  }) => void) => void
}

interface ChatAPI {
  send: (projectId: string, message: string) => Promise<any>
  getHistory: (projectId: string) => Promise<any[]>
  clearHistory: (projectId: string) => Promise<boolean>
  onMessage: (callback: (message: string, done: boolean) => void) => void
  // 流式聊天
  stream: (projectId: string, message: string) => Promise<any>
  onStreamChunk: (callback: (data: { chunk: string; isFirst: boolean }) => void) => void
  onStreamError: (callback: (data: { error: string }) => void) => void
}

interface SettingsAPI {
  get: () => Promise<any>
  set: (settings: Record<string, unknown>) => Promise<any>
  update: (settings: Record<string, unknown>) => Promise<any>
  getProviders: () => Promise<any[]>
}

interface FileAPI {
  selectFiles: (filters?: { name: string; extensions: string[] }[]) => Promise<string[]>
  selectDirectory: () => Promise<string | null>
  openPath: (path: string) => Promise<string>
  readText: (path: string) => Promise<string | null>
  writeText: (path: string, content: string) => Promise<boolean>
  exists: (path: string) => Promise<boolean>
}

interface AuthAPI {
  login: (username: string, password: string) => Promise<any>
  register: (username: string, password: string) => Promise<any>
  logout: () => Promise<boolean>
  getCurrentUser: () => Promise<any>
  isLoggedIn: () => Promise<boolean>
}

interface WindowAPI {
  minimize: () => Promise<void>
  maximize: () => Promise<void>
  close: () => Promise<void>
  isMaximized: () => Promise<boolean>
}

interface API {
  model: ModelAPI
  ocr: OCRAPI
  embedding: EmbeddingAPI
  project: ProjectAPI
  document: DocumentAPI
  chat: ChatAPI
  settings: SettingsAPI
  file: FileAPI
  auth: AuthAPI
  window: WindowAPI
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: API
  }
}

export {}
