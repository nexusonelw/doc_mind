import { BrowserWindow } from 'electron'
import { join, basename, extname } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync, copyFileSync } from 'fs'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { ProjectService } from './projectService'
import { OCRService } from './ocrService'
import { EmbeddingService } from './embeddingService'
import { DatabaseService, type Document as DbDocument } from './databaseService'

export interface Document {
  id: string
  projectId: string
  name: string
  originalPath: string
  markdownPath: string
  createdAt: string
  updatedAt: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  error?: string
  size: number
}

export class DocumentService {
  private static instance: DocumentService
  private processingQueue: Map<string, boolean> = new Map()

  private constructor() {}

  private emitProcessLog(
    projectId: string,
    documentId: string | null,
    level: 'info' | 'warn' | 'error',
    message: string
  ): void {
    const payload = {
      projectId,
      documentId,
      level,
      message,
      timestamp: new Date().toISOString()
    }
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('document:processLog', payload)
    }
  }

  public static getInstance(): DocumentService {
    if (!DocumentService.instance) {
      DocumentService.instance = new DocumentService()
    }
    return DocumentService.instance
  }

  private mapDbDocToDoc(dbDoc: DbDocument): Document {
    return {
      id: dbDoc.id,
      projectId: dbDoc.project_id,
      name: dbDoc.name,
      originalPath: dbDoc.file_path,
      markdownPath: dbDoc.markdown_path,
      createdAt: dbDoc.created_at,
      updatedAt: dbDoc.updated_at,
      status: dbDoc.status,
      error: dbDoc.error_message,
      size: dbDoc.size || 0
    }
  }

  /**
   * 获取项目的文档列表（以 SQLite 为唯一元数据源）
   */
  public listDocuments(projectId: string): Document[] {
    try {
      const dbDocs = DatabaseService.getInstance().getDocuments(projectId)
      return dbDocs.map((d) => this.mapDbDocToDoc(d))
    } catch (error) {
      log.error('Failed to list documents:', error)
      return []
    }
  }

  /**
   * 添加文档到项目
   */
  public addDocuments(projectId: string, filePaths: string[]): Document[] {
    const documents: Document[] = []
    const documentsDir = ProjectService.getInstance().getDocumentsDir(projectId)

    if (!existsSync(documentsDir)) {
      mkdirSync(documentsDir, { recursive: true })
    }

    for (const filePath of filePaths) {
      const doc = this.createDocument(projectId, filePath, documentsDir)
      documents.push(doc)
      this.emitProcessLog(projectId, doc.id, 'info', `已创建文档: ${doc.name}`)

      // 异步处理文档（OCR识别）
      this.processDocumentAsync(projectId, doc.id, doc.originalPath)
    }

    return documents
  }

  /**
   * 添加文档到项目（指定输出目录）
   */
  public addDocumentsWithOutputDir(projectId: string, filePaths: string[], outputDir: string): Document[] {
    const documents: Document[] = []
    const documentsDir = ProjectService.getInstance().getDocumentsDir(projectId)

    if (!existsSync(documentsDir)) {
      mkdirSync(documentsDir, { recursive: true })
    }

    // 确保输出目录存在
    if (!existsSync(outputDir)) {
      mkdirSync(outputDir, { recursive: true })
    }

    for (const filePath of filePaths) {
      const doc = this.createDocumentWithOutputDir(projectId, filePath, documentsDir, outputDir)
      documents.push(doc)
      this.emitProcessLog(projectId, doc.id, 'info', `已创建文档: ${doc.name}`)

      // 异步处理文档（OCR识别）
      this.processDocumentAsyncWithOutputDir(projectId, doc.id, doc.originalPath, outputDir)
    }

    return documents
  }

  /**
   * 创建文档记录（指定输出目录）
   */
  private createDocumentWithOutputDir(projectId: string, filePath: string, documentsDir: string, outputDir: string): Document {
    const id = uuidv4()
    const name = basename(filePath)
    const ext = extname(name)
    const baseName = name.replace(ext, '')
    const stats = statSync(filePath)

    const now = new Date().toISOString()

    // 复制原始文件到项目目录
    const originalDir = join(documentsDir, 'originals')
    if (!existsSync(originalDir)) {
      mkdirSync(originalDir, { recursive: true })
    }
    const destPath = join(originalDir, `${id}${ext}`)
    copyFileSync(filePath, destPath)

    const markdownPath = join(outputDir, `${baseName}_${id}.md`)
    const dbDoc: DbDocument = {
      id,
      project_id: projectId,
      name,
      file_path: destPath,
      markdown_path: markdownPath,
      status: 'pending',
      error_message: '',
      size: stats.size,
      created_at: now,
      updated_at: now
    }

    DatabaseService.getInstance().createDocument(dbDoc)

    log.info(`Created document with output dir: ${name} (${id})`)
    return this.mapDbDocToDoc(dbDoc)
  }

  /**
   * 异步处理文档（指定输出目录）
   */
  private async processDocumentAsyncWithOutputDir(projectId: string, documentId: string, filePath: string, outputDir: string): Promise<void> {
    if (this.processingQueue.get(documentId)) {
      log.warn(`Document ${documentId} is already being processed`)
      this.emitProcessLog(projectId, documentId, 'warn', '文档已在处理中，跳过重复任务')
      return
    }

    OCRService.getInstance().clearAbort(documentId)
    this.processingQueue.set(documentId, true)

    try {
      // 更新状态为处理中
      this.updateDocumentStatus(documentId, 'processing')
      this.emitProcessLog(projectId, documentId, 'info', '开始OCR处理')

      // 获取文档信息
      const doc = this.getDocument(documentId)
      if (!doc) throw new Error('文档记录丢失')

      // 执行OCR处理
      const ocrService = OCRService.getInstance()
      const result = await ocrService.processDocument(projectId, documentId, filePath, outputDir)

      if (result.success && result.markdown) {
        // 保存markdown内容到指定目录
        writeFileSync(doc.markdownPath, result.markdown, 'utf-8')

        // 更新状态为完成
        this.updateDocumentStatus(documentId, 'completed')
        this.emitProcessLog(projectId, documentId, 'info', 'OCR处理完成')

        log.info(`Document processed successfully with output dir: ${doc.name}`)
      } else {
        // 更新状态为失败
        this.updateDocumentStatus(documentId, 'failed', result.error)
        this.emitProcessLog(projectId, documentId, 'error', `OCR处理失败: ${result.error || 'Unknown error'}`)
        log.error(`Document processing failed: ${doc.name}`, result.error)
      }
    } catch (error) {
      log.error(`Failed to process document: ${error}`)
      this.updateDocumentStatus(documentId, 'failed', error instanceof Error ? error.message : 'Unknown error')
      this.emitProcessLog(projectId, documentId, 'error', `处理异常: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      this.processingQueue.delete(documentId)
    }
  }

  /**
   * 创建文档记录
   */
  private createDocument(projectId: string, filePath: string, documentsDir: string): Document {
    const id = uuidv4()
    const name = basename(filePath)
    const ext = extname(name)
    const baseName = name.replace(ext, '')
    const stats = statSync(filePath)

    const now = new Date().toISOString()

    // 复制原始文件到项目目录
    const originalDir = join(documentsDir, 'originals')
    if (!existsSync(originalDir)) {
      mkdirSync(originalDir, { recursive: true })
    }
    const destPath = join(originalDir, `${id}${ext}`)
    copyFileSync(filePath, destPath)

    const markdownPath = join(documentsDir, `${baseName}_${id}.md`)
    const dbDoc: DbDocument = {
      id,
      project_id: projectId,
      name,
      file_path: destPath,
      markdown_path: markdownPath,
      status: 'pending',
      error_message: '',
      size: stats.size,
      created_at: now,
      updated_at: now
    }

    DatabaseService.getInstance().createDocument(dbDoc)

    log.info(`Created document: ${name} (${id})`)
    return this.mapDbDocToDoc(dbDoc)
  }

  /**
   * 异步处理文档（OCR识别）
   */
  private async processDocumentAsync(projectId: string, documentId: string, filePath: string): Promise<void> {
    if (this.processingQueue.get(documentId)) {
      log.warn(`Document ${documentId} is already being processed`)
      this.emitProcessLog(projectId, documentId, 'warn', '文档已在处理中，跳过重复任务')
      return
    }

    OCRService.getInstance().clearAbort(documentId)
    this.processingQueue.set(documentId, true)

    try {
      // 更新状态为处理中
      this.updateDocumentStatus(documentId, 'processing')
      this.emitProcessLog(projectId, documentId, 'info', '开始OCR处理')

      // 获取文档信息
      const doc = this.getDocument(documentId)
      if (!doc) throw new Error('文档记录丢失')

      // 执行OCR处理
      const documentsDir = ProjectService.getInstance().getDocumentsDir(projectId)
      const ocrService = OCRService.getInstance()
      const result = await ocrService.processDocument(projectId, documentId, filePath, documentsDir)

      if (result.success && result.markdown) {
        // 保存markdown内容
        writeFileSync(doc.markdownPath, result.markdown, 'utf-8')

        // 更新状态为完成
        this.updateDocumentStatus(documentId, 'completed')
        this.emitProcessLog(projectId, documentId, 'info', 'OCR处理完成')

        log.info(`Document processed successfully: ${doc.name}`)
      } else {
        // 更新状态为失败
        this.updateDocumentStatus(documentId, 'failed', result.error)
        this.emitProcessLog(projectId, documentId, 'error', `OCR处理失败: ${result.error || 'Unknown error'}`)
        log.error(`Document processing failed: ${doc.name}`, result.error)
      }
    } catch (error) {
      log.error(`Failed to process document: ${error}`)
      this.updateDocumentStatus(documentId, 'failed', error instanceof Error ? error.message : 'Unknown error')
      this.emitProcessLog(projectId, documentId, 'error', `处理异常: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      this.processingQueue.delete(documentId)
    }
  }

  /**
   * 获取单个文档
   */
  public getDocument(documentId: string): Document | null {
    try {
      const dbDoc = DatabaseService.getInstance().getDocument(documentId)
      return dbDoc ? this.mapDbDocToDoc(dbDoc) : null
    } catch (error) {
      log.error('Failed to get document:', error)
      return null
    }
  }

  /**
   * 更新文档信息
   */
  public updateDocument(documentId: string, data: Partial<Document>): Document | null {
    try {
      const dbData: Partial<DbDocument> = {}
      if (data.name !== undefined) dbData.name = data.name
      if (data.status !== undefined) dbData.status = data.status
      if (data.error !== undefined) dbData.error_message = data.error
      if (data.originalPath !== undefined) dbData.file_path = data.originalPath
      if (data.markdownPath !== undefined) dbData.markdown_path = data.markdownPath
      if (data.size !== undefined) dbData.size = data.size

      DatabaseService.getInstance().updateDocument(documentId, dbData)
      return this.getDocument(documentId)
    } catch (error) {
      log.error('Failed to update document:', error)
      return null
    }
  }

  /**
   * 重新处理文档
   */
  public async reprocessDocument(documentId: string): Promise<boolean> {
    try {
      const doc = this.getDocument(documentId)
      if (!doc) {
        log.error(`Document not found: ${documentId}`)
        return false
      }

      // 检查是否正在处理中
      if (this.processingQueue.get(documentId)) {
        log.warn(`Document ${documentId} is already being processed`)
        return false
      }

      // 删除旧的markdown文件
      if (existsSync(doc.markdownPath)) {
        unlinkSync(doc.markdownPath)
      }

      // 删除旧的向量索引
      const embeddingService = EmbeddingService.getInstance()
      await embeddingService.deleteEmbeddings(doc.projectId, documentId)

      // 重新处理
      await this.processDocumentAsync(doc.projectId, documentId, doc.originalPath)

      log.info(`Reprocessing document: ${doc.name} (${doc.id})`)
      return true
    } catch (error) {
      log.error('Failed to reprocess document:', error)
      return false
    }
  }

  /**
   * 批量删除文档
   */
  public async deleteDocuments(documentIds: string[]): Promise<{ success: string[]; failed: string[] }> {
    const success: string[] = []
    const failed: string[] = []

    for (const documentId of documentIds) {
      try {
        const result = this.deleteDocument(documentId)
        if (result) {
          success.push(documentId)
        } else {
          failed.push(documentId)
        }
      } catch (error) {
        log.error(`Failed to delete document ${documentId}:`, error)
        failed.push(documentId)
      }
    }

    log.info(`Batch delete: ${success.length} succeeded, ${failed.length} failed`)
    return { success, failed }
  }

  /**
   * 删除文档
   */
  public deleteDocument(documentId: string): boolean {
    try {
      const doc = this.getDocument(documentId)
      if (!doc) {
        log.warn(`Document not found: ${documentId}`)
        return false
      }

      // 若仍在处理中，先请求中断，避免后台继续写入文件
      OCRService.getInstance().abortDocument(documentId)

      const documentsDir = ProjectService.getInstance().getDocumentsDir(doc.projectId)

      // 删除旧的元数据JSON文件（兼容旧版本）
      const metaPath = join(documentsDir, `${documentId}.json`)
      if (existsSync(metaPath)) {
        unlinkSync(metaPath)
      }

      // 删除原始文件
      if (existsSync(doc.originalPath)) {
        unlinkSync(doc.originalPath)
      }

      // 删除markdown文件
      if (existsSync(doc.markdownPath)) {
        unlinkSync(doc.markdownPath)
      }

      // 删除向量索引
      const embeddingService = EmbeddingService.getInstance()
      embeddingService.deleteEmbeddings(doc.projectId, documentId).catch(error => {
        log.error(`Failed to delete vectors for document ${documentId}:`, error)
      })

      // 从数据库删除文档
      DatabaseService.getInstance().deleteDocument(documentId)

      // 从处理队列中移除
      this.processingQueue.delete(documentId)

      log.info(`Deleted document: ${doc.name} (${documentId})`)
      return true
    } catch (error) {
      log.error('Failed to delete document:', error)
      return false
    }
  }

  /**
   * 删除项目所有文档
   */
  public async deleteProjectDocuments(projectId: string): Promise<boolean> {
    try {
      const documents = this.listDocuments(projectId)
      const documentIds = documents.map(d => d.id)

      await this.deleteDocuments(documentIds)

      // 删除文档目录
      const documentsDir = ProjectService.getInstance().getDocumentsDir(projectId)
      if (existsSync(documentsDir)) {
        this.deleteDirectory(documentsDir)
      }

      log.info(`Deleted all documents for project: ${projectId}`)
      return true
    } catch (error) {
      log.error('Failed to delete project documents:', error)
      return false
    }
  }

  private deleteDirectory(dirPath: string): void {
    if (existsSync(dirPath)) {
      readdirSync(dirPath).forEach(file => {
        const curPath = join(dirPath, file)
        if (statSync(curPath).isDirectory()) {
          this.deleteDirectory(curPath)
        } else {
          unlinkSync(curPath)
        }
      })
    }
  }

  /**
   * 更新文档状态
   */
  public updateDocumentStatus(documentId: string, status: Document['status'], error?: string): void {
    this.updateDocument(documentId, { status, error })
  }

  /**
   * 获取文档处理状态
   */
  public getProcessingStatus(): { total: number; processing: number } {
    return {
      total: this.processingQueue.size,
      processing: Array.from(this.processingQueue.values()).filter(v => v).length
    }
  }

  /**
   * 获取文档内容
   */
  public async getDocumentContent(documentId: string): Promise<string> {
    try {
      const doc = this.getDocument(documentId)
      if (!doc) {
        log.warn(`Document not found: ${documentId}`)
        return ''
      }

      if (!existsSync(doc.markdownPath)) {
        log.warn(`Markdown file not found: ${doc.markdownPath}`)
        return ''
      }

      return readFileSync(doc.markdownPath, 'utf-8')
    } catch (error) {
      log.error(`Failed to get document content: ${documentId}`, error)
      return ''
    }
  }

  /**
   * 重新解析文档（OCR）
   */
  public async reparseDocument(documentId: string): Promise<boolean> {
    return this.reprocessDocument(documentId)
  }

  /**
   * 停止处理文档
   */
  public stopDocument(documentId: string): boolean {
    if (this.processingQueue.has(documentId)) {
      OCRService.getInstance().abortDocument(documentId)
      return true
    }
    return false
  }
}
