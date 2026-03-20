import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// 自定义API
const api = {
  // 模型管理
  model: {
    checkStatus: () => ipcRenderer.invoke('model:checkStatus'),
    downloadModel: (modelType: string) => ipcRenderer.invoke('model:download', modelType),
    loadModel: (modelType: string) => ipcRenderer.invoke('model:load', modelType),
    getStatus: () => ipcRenderer.invoke('model:getStatus'),
    onProgress: (callback: (progress: number) => void) => {
      ipcRenderer.on('model:progress', (_event, progress) => callback(progress))
    },
    // 模型下载服务
    download: (url: string) => ipcRenderer.invoke('model:download', url),
    isDownloaded: (filename: string) => ipcRenderer.invoke('model:isDownloaded', filename),
    getSize: (filename: string) => ipcRenderer.invoke('model:getSize', filename),
    delete: (filename: string) => ipcRenderer.invoke('model:delete', filename),
    listDownloaded: () => ipcRenderer.invoke('model:listDownloaded'),
    getModelsDir: () => ipcRenderer.invoke('model:getModelsDir'),
    getAvailableModels: () => ipcRenderer.invoke('model:getAvailableModels'),
    getLlamaCppStatus: () => ipcRenderer.invoke('llamaCpp:getStatus'),
    ensureLlamaCppInstalled: (forceRebuild?: boolean) =>
      ipcRenderer.invoke('llamaCpp:ensureInstalled', Boolean(forceRebuild)),
    getLlamaCppBinaryPath: (binaryName: string) => ipcRenderer.invoke('llamaCpp:getBinaryPath', binaryName),
    onDownloadProgress: (callback: (data: { url: string; progress: unknown }) => void) => {
      ipcRenderer.on('model:downloadProgress', (_event, data) => callback(data))
    }
  },

  // OCR处理
  ocr: {
    parse: (filePath: string, outputDir?: string) => ipcRenderer.invoke('ocr:parse', filePath, outputDir),
    parseBatch: (filePaths: string[], outputDir?: string) => ipcRenderer.invoke('ocr:parseBatch', filePaths, outputDir),
    getProgress: () => ipcRenderer.invoke('ocr:getProgress'),
    onProgress: (callback: (progress: number, current: string) => void) => {
      ipcRenderer.on('ocr:progress', (_event, progress, current) => callback(progress, current))
    },
    startPureBatch: (filePaths: string[], outputDir: string) => ipcRenderer.invoke('ocr:startPureBatch', filePaths, outputDir),
    onPureProgress: (callback: (data: any) => void) => {
      ipcRenderer.on('ocr:pureProgress', (_event, data) => callback(data))
    },
    stopPureTask: (docId: string) => ipcRenderer.invoke('ocr:stopPureTask', docId),
    downloadLibreOffice: (targetDir: string) => ipcRenderer.invoke('ocr:downloadLibreOffice', targetDir),
    onLibreOfficeProgress: (callback: (progress: number) => void) => {
      ipcRenderer.removeAllListeners('ocr:libreOfficeDownloadProgress')
      ipcRenderer.on('ocr:libreOfficeDownloadProgress', (_event, progress) => callback(progress))
    }
  },

  // 向量处理
  embedding: {
    generate: (texts: string[]) => ipcRenderer.invoke('embedding:generate', texts),
    search: (query: string, projectId: string, topK?: number) => 
      ipcRenderer.invoke('embedding:search', query, projectId, topK),
    index: (projectId: string) => ipcRenderer.invoke('embedding:index', projectId)
  },

  // 项目管理
  project: {
    list: () => ipcRenderer.invoke('project:list'),
    create: (name: string, description?: string) => ipcRenderer.invoke('project:create', name, description),
    delete: (projectId: string) => ipcRenderer.invoke('project:delete', projectId),
    get: (projectId: string) => ipcRenderer.invoke('project:get', projectId),
    update: (projectId: string, data: Record<string, unknown>) => ipcRenderer.invoke('project:update', projectId, data)
  },

  // 文档管理
  document: {
    list: (projectId: string) => ipcRenderer.invoke('document:list', projectId),
    add: (projectId: string, filePaths: string[]) => ipcRenderer.invoke('document:add', projectId, filePaths),
    addOne: (projectId: string, filePath: string) => ipcRenderer.invoke('document:add', projectId, [filePath]),
    addWithOutputDir: (projectId: string, filePaths: string[], outputDir: string) => 
      ipcRenderer.invoke('document:addWithOutputDir', projectId, filePaths, outputDir),
    delete: (documentId: string) => ipcRenderer.invoke('document:delete', documentId),
    batchDelete: (documentIds: string[]) => ipcRenderer.invoke('document:batchDelete', documentIds),
    getContent: (documentId: string) => ipcRenderer.invoke('document:getContent', documentId),
    reparse: (documentId: string) => ipcRenderer.invoke('document:reparse', documentId),
    stop: (documentId: string) => ipcRenderer.invoke('document:stop', documentId),
    onProcessLog: (
      callback: (data: {
        projectId: string
        documentId: string | null
        level: 'info' | 'warn' | 'error'
        message: string
        timestamp: string
      }) => void
    ) => {
      ipcRenderer.on('document:processLog', (_event, data) => callback(data))
    },
    onProgress: (
      callback: (data: { documentId: string; progress: number; total: number }) => void
    ) => {
      ipcRenderer.on('document:progress', (_event, data) => callback(data))
    }
  },

  // 聊天功能
  chat: {
    send: (projectId: string, message: string) => ipcRenderer.invoke('chat:send', projectId, message),
    getHistory: (projectId: string) => ipcRenderer.invoke('chat:getHistory', projectId),
    clearHistory: (projectId: string) => ipcRenderer.invoke('chat:clearHistory', projectId),
    // 流式聊天
    stream: (projectId: string, message: string) => ipcRenderer.invoke('chat:stream', projectId, message),
    onStreamChunk: (callback: (data: { chunk: string; isFirst: boolean }) => void) => {
      ipcRenderer.on('chat:streamChunk', (_event, data) => callback(data))
    },
    onStreamError: (callback: (data: { error: string }) => void) => {
      ipcRenderer.on('chat:streamError', (_event, data) => callback(data))
    },
    onMessage: (callback: (message: string, done: boolean) => void) => {
      ipcRenderer.on('chat:message', (_event, message, done) => callback(message, done))
    }
  },

  // 设置管理
  settings: {
    initialize: () => ipcRenderer.invoke('settings:initialize'),
    get: () => ipcRenderer.invoke('settings:get'),
    set: (settings: Record<string, unknown>) => ipcRenderer.invoke('settings:set', settings),
    update: (settings: Record<string, unknown>) => ipcRenderer.invoke('settings:set', settings),
    getProviders: () => ipcRenderer.invoke('settings:getProviders')
  },

  // 文件操作
  file: {
    selectFiles: (filters?: { name: string; extensions: string[] }[]) => 
      ipcRenderer.invoke('file:selectFiles', filters),
    selectDirectory: () => ipcRenderer.invoke('file:selectDirectory'),
    openPath: (path: string) => ipcRenderer.invoke('file:openPath', path),
    readText: (path: string) => ipcRenderer.invoke('file:readText', path),
    writeText: (path: string, content: string) => ipcRenderer.invoke('file:writeText', path, content),
    exists: (path: string) => ipcRenderer.invoke('file:exists', path)
  },

  // 用户认证
  auth: {
    login: (username: string, password: string, rememberMe?: boolean) => ipcRenderer.invoke('auth:login', username, password, rememberMe),
    register: (username: string, password: string) => ipcRenderer.invoke('auth:register', username, password),
    logout: () => ipcRenderer.invoke('auth:logout'),
    getCurrentUser: () => ipcRenderer.invoke('auth:getCurrentUser'),
    isLoggedIn: () => ipcRenderer.invoke('auth:isLoggedIn'),
    checkStatus: () => ipcRenderer.invoke('auth:checkStatus')
  },

  // 窗口操作
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized')
  }
}

// 使用contextBridge暴露API
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('Failed to expose API:', error)
  }
} else {
  // @ts-ignore
  window.electron = electronAPI
  // @ts-ignore
  window.api = api
}
