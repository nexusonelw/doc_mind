import { ipcMain, dialog, BrowserWindow, app } from 'electron'
import { join, basename } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'fs'
import log from 'electron-log/main'
import { ModelManager } from './services/modelManager'
import { ProjectService } from './services/projectService'
import { DocumentService } from './services/documentService'
import { ChatService } from './services/chatService'
import { SettingsService } from './services/settingsService'
import { AuthService } from './services/authService'
import { OCRService } from './services/ocrService'
import { EmbeddingService } from './services/embeddingService'
import { LLMService } from './services/llmService'
import ModelDownloadService, { PADDLE_OCR_MODELS, QWEN3_EMBEDDING_MODELS } from './services/modelDownloadService'
import { BM25Service } from './services/bm25Service'
import { MCPToolService } from './services/mcpToolService'
import { PromptService } from './services/promptService'
import { LibreOfficeDownloader } from './services/libreOfficeDownloader'
import { LlamaCppBinaryService } from './services/llamaCppBinaryService'
import { v4 as uuidv4 } from 'uuid'

export function setupIpcHandlers(): void {
  log.info('Setting up IPC handlers...')

  // 模型管理
  ipcMain.handle('model:checkStatus', async () => {
    const modelManager = ModelManager.getInstance()
    return await modelManager.checkStatus()
  })

  // 注意：model:download 在下方使用 modelDownloadService 实现

  ipcMain.handle('model:load', async (_event, modelType: string) => {
    const modelManager = ModelManager.getInstance()
    if (modelType === 'ocr') {
      await modelManager.loadOCRModel()
    } else if (modelType === 'embedding') {
      await modelManager.loadEmbeddingModel()
    }
  })

  ipcMain.handle('model:getStatus', () => {
    const modelManager = ModelManager.getInstance()
    return modelManager.getStatus()
  })

  // 模型下载服务
  const modelDownloadService = ModelDownloadService.getInstance()
  const llamaCppBinaryService = LlamaCppBinaryService.getInstance()

  ipcMain.handle('model:download', async (event, url: string) => {
    try {
      await modelDownloadService.downloadModel(url, (progress) => {
        event.sender.send('model:downloadProgress', { url, progress })
      })
      return { success: true }
    } catch (error) {
      log.error('Model download error:', error)
      event.sender.send('model:downloadProgress', {
        url,
        progress: {
          type: 'error',
          percent: 0,
          downloaded: 0,
          total: 0,
          speed: 0,
          eta: 0,
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      })
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('model:isDownloaded', async (_event, filename: string) => {
    return modelDownloadService.isModelDownloaded(filename)
  })

  ipcMain.handle('model:getSize', async (_event, filename: string) => {
    return await modelDownloadService.getModelSize(filename)
  })

  ipcMain.handle('model:delete', async (_event, filename: string) => {
    return await modelDownloadService.deleteModel(filename)
  })

  ipcMain.handle('model:listDownloaded', async () => {
    return await modelDownloadService.listDownloadedModels()
  })

  ipcMain.handle('model:getModelsDir', () => {
    return modelDownloadService.getModelsDir()
  })

  ipcMain.handle('model:getAvailableModels', () => {
    return {
      ocr: PADDLE_OCR_MODELS,
      embedding: QWEN3_EMBEDDING_MODELS
    }
  })

  // llama.cpp 二进制管理
  ipcMain.handle('llamaCpp:getStatus', async () => {
    return await llamaCppBinaryService.getStatus()
  })

  ipcMain.handle('llamaCpp:ensureInstalled', async (_event, forceRebuild: boolean = false) => {
    return await llamaCppBinaryService.ensureInstalled(forceRebuild)
  })

  ipcMain.handle('llamaCpp:getBinaryPath', async (_event, binaryName: string) => {
    return llamaCppBinaryService.getBinaryPath(binaryName)
  })

  // OCR处理
  ipcMain.handle('ocr:parse', async (_event, filePath: string, outputDir?: string) => {
    log.info(`OCR parsing: ${filePath}`)
    const ocrService = OCRService.getInstance()
    try {
      const result = await ocrService.parse(filePath, outputDir)
      return { success: true, ...result }
    } catch (error) {
      log.error('OCR parse error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('ocr:parseBatch', async (_event, filePaths: string[], outputDir?: string) => {
    log.info(`OCR batch parsing: ${filePaths.length} files`)
    const ocrService = OCRService.getInstance()
    try {
      const results = await ocrService.parseBatch(filePaths, outputDir)
      return { success: true, results }
    } catch (error) {
      log.error('OCR batch parse error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('ocr:getProgress', () => {
    const ocrService = OCRService.getInstance()
    return ocrService.getProgress()
  })

  ipcMain.handle('ocr:checkStatus', async () => {
    const ocrService = OCRService.getInstance()
    return await ocrService.checkStatus()
  })

  ipcMain.handle('ocr:startPureBatch', async (event, filePaths: string[], outputDir: string) => {
    const taskId = uuidv4()

    setTimeout(async () => {
      const ocrService = OCRService.getInstance()
      for (let i = 0; i < filePaths.length; i++) {
        const filePath = filePaths[i]
        const docId = `pure_${taskId}_${i}`

        if (!event.sender.isDestroyed()) {
          event.sender.send('ocr:pureProgress', { taskId, docId, filePath, status: 'processing', index: i, total: filePaths.length })
        }

        try {
          const result = await ocrService.processDocument('pure_ocr', docId, filePath, outputDir)
          if (!event.sender.isDestroyed()) {
            if (result.success) {
              event.sender.send('ocr:pureProgress', { taskId, docId, filePath, status: 'completed', index: i, total: filePaths.length })
            } else {
              event.sender.send('ocr:pureProgress', { taskId, docId, filePath, status: 'failed', error: result.error, index: i, total: filePaths.length })
            }
          }
        } catch (e) {
          if (!event.sender.isDestroyed()) {
            event.sender.send('ocr:pureProgress', {
              taskId,
              docId,
              filePath,
              status: 'failed',
              error: e instanceof Error ? e.message : 'Unknown error',
              index: i,
              total: filePaths.length
            })
          }
        }
      }

      if (!event.sender.isDestroyed()) {
        event.sender.send('ocr:pureProgress', { taskId, status: 'all_completed' })
      }
    }, 100)

    return { taskId }
  })

  ipcMain.handle('ocr:stopPureTask', async (_event, docId: string) => {
    OCRService.getInstance().abortDocument(docId)
    return { success: true }
  })

  ipcMain.handle('ocr:downloadLibreOffice', async (event, targetDir: string) => {
    try {
      const exePath = await LibreOfficeDownloader.downloadAndInstall(targetDir, (progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('ocr:libreOfficeDownloadProgress', progress)
        }
      })
      return { success: true, path: exePath }
    } catch (error) {
      log.error('LibreOffice download error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // 向量处理
  ipcMain.handle('embedding:generate', async (_event, texts: string[]) => {
    log.info(`Generating embeddings for ${texts.length} texts`)
    const embeddingService = EmbeddingService.getInstance()
    const embeddings = await Promise.all(texts.map(text => embeddingService.generateEmbedding(text)))
    return embeddings
  })

  ipcMain.handle('embedding:search', async (_event, query: string, projectId: string, topK: number = 5) => {
    log.info(`Searching embeddings for query: ${query}`)
    const embeddingService = EmbeddingService.getInstance()
    return await embeddingService.search(projectId, query, topK)
  })

  ipcMain.handle('embedding:index', async (_event, projectId: string) => {
    log.info(`Indexing project: ${projectId}`)
    const documentService = DocumentService.getInstance()
    const documents = documentService.listDocuments(projectId)
    
    const docsWithContent = await Promise.all(
      documents.map(async (doc: any) => {
        const content = await documentService.getDocumentContent(doc.id)
        return {
          id: doc.id,
          name: doc.name,
          content
        }
      })
    )
    
    const embeddingService = EmbeddingService.getInstance()
    await embeddingService.indexProject(projectId, docsWithContent)
    return { success: true }
  })

  // 项目管理
  ipcMain.handle('project:list', async () => {
    const projectService = ProjectService.getInstance()
    return projectService.listProjects()
  })

  ipcMain.handle('project:create', async (_event, name: string, description?: string) => {
    const projectService = ProjectService.getInstance()
    return projectService.createProject(name, description)
  })

  ipcMain.handle('project:delete', async (_event, projectId: string) => {
    const projectService = ProjectService.getInstance()
    return projectService.deleteProject(projectId)
  })

  ipcMain.handle('project:get', async (_event, projectId: string) => {
    const projectService = ProjectService.getInstance()
    return projectService.getProject(projectId)
  })

  ipcMain.handle('project:update', async (_event, projectId: string, data: Record<string, unknown>) => {
    const projectService = ProjectService.getInstance()
    return projectService.updateProject(projectId, data)
  })

  // 文档管理
  ipcMain.handle('document:list', async (_event, projectId: string) => {
    const documentService = DocumentService.getInstance()
    return documentService.listDocuments(projectId)
  })

  ipcMain.handle('document:add', async (_event, projectId: string, filePaths: string[]) => {
    const documentService = DocumentService.getInstance()
    return documentService.addDocuments(projectId, filePaths)
  })

  ipcMain.handle('document:addWithOutputDir', async (_event, projectId: string, filePaths: string[], outputDir: string) => {
    const documentService = DocumentService.getInstance()
    return documentService.addDocumentsWithOutputDir(projectId, filePaths, outputDir)
  })

  ipcMain.handle('document:delete', async (_event, documentId: string) => {
    const documentService = DocumentService.getInstance()
    return documentService.deleteDocument(documentId)
  })

  ipcMain.handle('document:getContent', async (_event, documentId: string) => {
    const documentService = DocumentService.getInstance()
    return documentService.getDocumentContent(documentId)
  })

  ipcMain.handle('document:reparse', async (_event, documentId: string) => {
    const documentService = DocumentService.getInstance()
    return documentService.reparseDocument(documentId)
  })

  // 聊天功能
  ipcMain.handle('chat:send', async (_event, projectId: string, message: string) => {
    const chatService = ChatService.getInstance()
    return chatService.sendMessage(projectId, message)
  })

  ipcMain.handle('chat:getHistory', async (_event, projectId: string) => {
    const chatService = ChatService.getInstance()
    return chatService.getHistory(projectId)
  })

  ipcMain.handle('chat:clearHistory', async (_event, projectId: string) => {
    const chatService = ChatService.getInstance()
    return chatService.clearHistory(projectId)
  })

  // 流式聊天
  ipcMain.handle('chat:stream', async (event, projectId: string, message: string) => {
    const chatService = ChatService.getInstance()
    return new Promise((resolve) => {
      chatService.streamMessage(projectId, message, (chunk, isFirst) => {
        event.sender.send('chat:streamChunk', { chunk, isFirst })
      }).then(result => {
        resolve(result)
      }).catch(error => {
        event.sender.send('chat:streamError', { error: error.message })
        resolve({ 
          id: '', 
          role: 'assistant' as const, 
          content: `错误: ${error.message}`, 
          timestamp: new Date().toISOString() 
        })
      })
    })
  })

  // 设置管理
  ipcMain.handle('settings:initialize', async () => {
    const settingsService = SettingsService.getInstance()
    await settingsService.initialize()
    return { success: true }
  })

  ipcMain.handle('settings:get', async () => {
    const settingsService = SettingsService.getInstance()
    return settingsService.getSettings()
  })

  ipcMain.handle('settings:set', async (_event, settings: Record<string, unknown>) => {
    const settingsService = SettingsService.getInstance()
    return settingsService.setSettings(settings)
  })

  ipcMain.handle('settings:getProviders', async () => {
    const settingsService = SettingsService.getInstance()
    return settingsService.getProviders()
  })

  // LLM测试连接
  ipcMain.handle('llm:testConnection', async () => {
    const llmService = LLMService.getInstance()
    return await llmService.testConnection()
  })

  // 文件操作
  ipcMain.handle('file:selectFiles', async (_event, filters?: { name: string; extensions: string[] }[]) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: filters || [
        { name: 'Documents', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'html', 'htm', 'txt', 'md', 'csv', 'json'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('file:selectDirectory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle('file:openPath', async (_event, path: string) => {
    const { shell } = require('electron')
    return shell.openPath(path)
  })

  ipcMain.handle('file:readText', async (_event, path: string) => {
    if (existsSync(path)) {
      return readFileSync(path, 'utf-8')
    }
    return null
  })

  ipcMain.handle('file:writeText', async (_event, path: string, content: string) => {
    const dir = join(path, '..')
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    writeFileSync(path, content, 'utf-8')
    return true
  })

  ipcMain.handle('file:exists', async (_event, path: string) => {
    return existsSync(path)
  })

  // 用户认证
  ipcMain.handle('auth:login', async (_event, username: string, password: string, rememberMe?: boolean) => {
    const authService = AuthService.getInstance()
    return authService.login(username, password, rememberMe)
  })

  ipcMain.handle('auth:register', async (_event, username: string, password: string) => {
    const authService = AuthService.getInstance()
    return authService.register(username, password)
  })

  ipcMain.handle('auth:logout', async () => {
    const authService = AuthService.getInstance()
    return authService.logout()
  })

  ipcMain.handle('auth:getCurrentUser', async () => {
    const authService = AuthService.getInstance()
    return authService.getCurrentUser()
  })

  ipcMain.handle('auth:isLoggedIn', async () => {
    const authService = AuthService.getInstance()
    return authService.isLoggedIn()
  })

  ipcMain.handle('auth:checkStatus', async () => {
    const authService = AuthService.getInstance()
    return authService.checkStatus()
  })

  // 窗口操作
  ipcMain.handle('window:minimize', () => {
    const win = BrowserWindow.getFocusedWindow()
    if (win) win.minimize()
  })

  ipcMain.handle('window:maximize', () => {
    const win = BrowserWindow.getFocusedWindow()
    if (win) {
      if (win.isMaximized()) {
        win.unmaximize()
      } else {
        win.maximize()
      }
    }
  })

  ipcMain.handle('window:close', () => {
    const win = BrowserWindow.getFocusedWindow()
    if (win) win.close()
  })

  ipcMain.handle('window:isMaximized', () => {
    const win = BrowserWindow.getFocusedWindow()
    return win ? win.isMaximized() : false
  })

  // ==================== BM25检索相关 ====================
  ipcMain.handle('bm25:search', async (_event, projectId: string, query: string, topK: number = 10) => {
    log.info(`BM25 search: projectId=${projectId}, query=${query}`)
    try {
      const bm25Service = BM25Service.getInstance()
      const results = await bm25Service.search(query, projectId, topK)
      return { success: true, results }
    } catch (error) {
      log.error('BM25 search error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('bm25:hybridSearch', async (_event, projectId: string, query: string, topK: number = 10, alpha: number = 0.5) => {
    log.info(`BM25 hybrid search: projectId=${projectId}, query=${query}, alpha=${alpha}`)
    try {
      const bm25Service = BM25Service.getInstance()
      const embeddingService = EmbeddingService.getInstance()
      const vectorResults = await embeddingService.search(projectId, query, topK * 2)
      const results = await bm25Service.hybridSearch(
        query,
        vectorResults.map(r => ({ documentId: r.documentId, score: r.score })),
        projectId,
        topK,
        alpha
      )
      return { success: true, results }
    } catch (error) {
      log.error('BM25 hybrid search error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('bm25:initialize', async (_event, projectId: string) => {
    log.info(`BM25 initialize: projectId=${projectId}`)
    try {
      const bm25Service = BM25Service.getInstance()
      bm25Service.rebuildIndex()
      return { success: true }
    } catch (error) {
      log.error('BM25 initialize error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('bm25:getStats', async (_event, projectId: string) => {
    log.info(`BM25 getStats: projectId=${projectId}`)
    try {
      const bm25Service = BM25Service.getInstance()
      const stats = bm25Service.getStats()
      return { success: true, stats }
    } catch (error) {
      log.error('BM25 getStats error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // ==================== MCP工具相关 ====================
  ipcMain.handle('mcp:getTools', async () => {
    log.info('MCP getTools')
    try {
      const mcpService = MCPToolService.getInstance()
      const tools = await mcpService.getTools()
      return { success: true, tools }
    } catch (error) {
      log.error('MCP getTools error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('mcp:execute', async (_event, toolName: string, args: Record<string, unknown>) => {
    log.info(`MCP execute: toolName=${toolName}`)
    try {
      const mcpService = MCPToolService.getInstance()
      const result = await mcpService.executeTool(toolName, args)
      return { success: true, result }
    } catch (error) {
      log.error('MCP execute error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // ==================== 提示词管理相关 ====================
  ipcMain.handle('prompt:getTemplates', async () => {
    log.info('Prompt getTemplates')
    try {
      const promptService = PromptService.getInstance()
      const templates = await promptService.getTemplates()
      return { success: true, templates }
    } catch (error) {
      log.error('Prompt getTemplates error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:getTemplate', async (_event, templateId: string) => {
    log.info(`Prompt getTemplate: templateId=${templateId}`)
    try {
      const promptService = PromptService.getInstance()
      const template = await promptService.getTemplate(templateId)
      return { success: true, template }
    } catch (error) {
      log.error('Prompt getTemplate error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:createTemplate', async (_event, template: { name: string; content: string; description?: string }) => {
    log.info(`Prompt createTemplate: name=${template.name}`)
    try {
      const promptService = PromptService.getInstance()
      const newTemplate = await promptService.createTemplate(template)
      return { success: true, template: newTemplate }
    } catch (error) {
      log.error('Prompt createTemplate error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:updateTemplate', async (_event, templateId: string, updates: { name?: string; content?: string; description?: string }) => {
    log.info(`Prompt updateTemplate: templateId=${templateId}`)
    try {
      const promptService = PromptService.getInstance()
      const updated = await promptService.updateTemplate(templateId, updates)
      return { success: true, template: updated }
    } catch (error) {
      log.error('Prompt updateTemplate error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:deleteTemplate', async (_event, templateId: string) => {
    log.info(`Prompt deleteTemplate: templateId=${templateId}`)
    try {
      const promptService = PromptService.getInstance()
      await promptService.deleteTemplate(templateId)
      return { success: true }
    } catch (error) {
      log.error('Prompt deleteTemplate error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:getProjectPrompt', async (_event, projectId: string) => {
    log.info(`Prompt getProjectPrompt: projectId=${projectId}`)
    try {
      const promptService = PromptService.getInstance()
      const prompt = await promptService.getProjectPrompt(projectId)
      return { success: true, prompt }
    } catch (error) {
      log.error('Prompt getProjectPrompt error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:setProjectPrompt', async (_event, projectId: string, config: { templateId?: string; customPrompt?: string; systemPrompt?: string }) => {
    log.info(`Prompt setProjectPrompt: projectId=${projectId}`)
    try {
      const promptService = PromptService.getInstance()
      await promptService.setProjectPrompt(projectId, config)
      return { success: true }
    } catch (error) {
      log.error('Prompt setProjectPrompt error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('prompt:buildRAGPrompt', async (_event, projectId: string, query: string, contextLimit: number = 5) => {
    log.info(`Prompt buildRAGPrompt: projectId=${projectId}, query=${query}`)
    try {
      const promptService = PromptService.getInstance()
      const ragPrompt = await promptService.buildRAGPrompt(projectId, query, contextLimit)
      return { success: true, ragPrompt }
    } catch (error) {
      log.error('Prompt buildRAGPrompt error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // ==================== 文档管理相关（完善） ====================
  ipcMain.handle('document:get', async (_event, documentId: string) => {
    log.info(`Document get: documentId=${documentId}`)
    try {
      const documentService = DocumentService.getInstance()
      const document = documentService.getDocument(documentId)
      return { success: true, document }
    } catch (error) {
      log.error('Document get error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('document:update', async (_event, documentId: string, data: { name?: string; status?: string; error?: string; originalPath?: string; markdownPath?: string; size?: number }) => {
    log.info(`Document update: documentId=${documentId}`)
    try {
      const documentService = DocumentService.getInstance()
      const document = documentService.updateDocument(documentId, data)
      return { success: true, document }
    } catch (error) {
      log.error('Document update error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('document:reprocess', async (_event, documentId: string) => {
    log.info(`Document reprocess: documentId=${documentId}`)
    try {
      const documentService = DocumentService.getInstance()
      const result = await documentService.reprocessDocument(documentId)
      return { success: result }
    } catch (error) {
      log.error('Document reprocess error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('document:batchDelete', async (_event, documentIds: string[]) => {
    log.info(`Document batchDelete: ${documentIds.length} documents`)
    try {
      const documentService = DocumentService.getInstance()
      const result = await documentService.deleteDocuments(documentIds)
      return { success: true, ...result }
    } catch (error) {
      log.error('Document batchDelete error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle('document:stop', async (_event, documentId: string) => {
    log.info(`Document stop: documentId=${documentId}`)
    try {
      const documentService = DocumentService.getInstance()
      const result = documentService.stopDocument(documentId)
      return { success: result }
    } catch (error) {
      log.error('Document stop error:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  log.info('IPC handlers setup complete')
}
