import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'fs'
import log from 'electron-log/main'
import { ProjectService } from './projectService'
import { DatabaseService } from './databaseService'
import { SettingsService } from './settingsService'
import { LlamaCppBinaryService } from './llamaCppBinaryService'

export interface EmbeddingResult {
  documentId: string
  chunks: EmbeddingChunk[]
}

export interface EmbeddingChunk {
  id: string
  content: string
  embedding: number[]
  metadata: {
    documentId: string
    documentName: string
    chunkIndex: number
    totalChunks: number
  }
}

export interface SearchResult {
  documentId: string
  documentName: string
  content: string
  score: number
}

class EmbeddingService {
  private static instance: EmbeddingService
  private ollamaAvailable: boolean = false

  private constructor() {}

  public static getInstance(): EmbeddingService {
    if (!EmbeddingService.instance) {
      EmbeddingService.instance = new EmbeddingService()
    }
    return EmbeddingService.instance
  }

  /**
   * 检查Ollama服务是否可用
   */
  public async checkOllama(): Promise<boolean> {
    try {
      const response = await fetch('http://localhost:11434/api/tags', {
        method: 'GET',
        signal: AbortSignal.timeout(5000)
      })
      this.ollamaAvailable = response.ok
      log.info(`Ollama available: ${this.ollamaAvailable}`)
      return this.ollamaAvailable
    } catch (error) {
      log.warn('Ollama not available:', error)
      this.ollamaAvailable = false
      return false
    }
  }

  /**
   * 生成文本的embedding
   */
  public async generateEmbedding(text: string): Promise<number[]> {
    const settings = SettingsService.getInstance().getSettings()
    const modelName = settings.embeddingModel || 'nomic-embed-text'
    const isLocalModel = settings.embeddingProvider === 'local' || modelName.toLowerCase().endsWith('.gguf')
    
    log.info(`Generating embedding with model: ${modelName}`)
    
    try {
      // 优先使用 Ollama（仅在配置为 ollama 且非本地文件模型时）
      if (!isLocalModel && settings.embeddingProvider === 'ollama') {
        if (this.ollamaAvailable || await this.checkOllama()) {
          const response = await fetch('http://localhost:11434/api/embeddings', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              model: modelName,
              prompt: text
            })
          })

          if (response.ok) {
            const data = await response.json()
            log.info(`Generated embedding with ${data.embedding?.length || 0} dimensions`)
            return data.embedding
          }
        }
      }

      // 使用本地 llama.cpp + GGUF embedding 模型
      const localModelPath = this.resolveLocalEmbeddingModelPath(modelName)
      if (!localModelPath) {
        throw new Error(`未找到本地 Embedding GGUF 模型: ${modelName}（请先在模型管理中下载）`)
      }
      return await this.generateEmbeddingViaLocal(localModelPath, text)
    } catch (error) {
      log.error('Failed to generate embedding:', error)
      throw error
    }
  }

  private resolveLocalEmbeddingModelPath(modelName: string): string | null {
    if (modelName.endsWith('.gguf') && existsSync(modelName)) {
      return modelName
    }

    const normalizedModelName = modelName.toLowerCase()
    const modelDirs = [
      join(app.getPath('userData'), 'models'),
      join(process.env.HOME || '', 'Library/Application Support/docmind/models')
    ]

    for (const dir of modelDirs) {
      if (!dir || !existsSync(dir)) continue
      const files = readdirSync(dir).filter((file) => file.toLowerCase().endsWith('.gguf'))
      if (files.length === 0) continue

      const exact = files.find((file) => file.toLowerCase() === normalizedModelName)
      if (exact) return join(dir, exact)

      const byName = files.find((file) => file.toLowerCase().includes(normalizedModelName.replace(':', '-')))
      if (byName) return join(dir, byName)

      const qwenEmbedding = files.find((file) => /qwen.*embedding/i.test(file))
      if (qwenEmbedding) return join(dir, qwenEmbedding)
    }
    return null
  }

  private async generateEmbeddingViaLocal(modelPath: string, text: string): Promise<number[]> {
    const llamaCppBinaryService = LlamaCppBinaryService.getInstance()
    const installStatus = await llamaCppBinaryService.ensureInstalled()
    if (!installStatus.installed || installStatus.error) {
      throw new Error(installStatus.error || 'llama.cpp 二进制未就绪')
    }

    const embeddingBinary = llamaCppBinaryService.getBinaryPath('llama-embedding')
    if (!embeddingBinary) {
      throw new Error('未找到 llama-embedding 可执行文件')
    }

    const { stdout } = await this.execFileWithOutput(embeddingBinary, [
      '-m',
      modelPath,
      '-p',
      text,
      '--embd-output-format',
      'json'
    ])

    const parsed = this.extractEmbeddingJson(stdout)
    const embedding = parsed?.data?.[0]?.embedding
    if (!Array.isArray(embedding) || embedding.length === 0) {
      throw new Error('本地 embedding 输出为空或格式无效')
    }
    return embedding as number[]
  }

  private extractEmbeddingJson(stdout: string): any {
    const start = stdout.indexOf('{')
    if (start < 0) {
      return null
    }

    let depth = 0
    let inString = false
    let escaped = false

    for (let i = start; i < stdout.length; i++) {
      const ch = stdout[i]
      if (inString) {
        if (escaped) {
          escaped = false
          continue
        }
        if (ch === '\\') {
          escaped = true
          continue
        }
        if (ch === '"') {
          inString = false
        }
        continue
      }

      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{') depth++
      if (ch === '}') {
        depth--
        if (depth === 0) {
          const jsonText = stdout.slice(start, i + 1)
          return JSON.parse(jsonText)
        }
      }
    }

    return null
  }

  private async execFileWithOutput(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    const { spawn } = await import('child_process')
    return await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill('SIGTERM')
      }, 120 * 1000)

      child.stdout.on('data', (buf: Buffer) => {
        stdout += buf.toString('utf-8')
      })
      child.stderr.on('data', (buf: Buffer) => {
        stderr += buf.toString('utf-8')
      })
      child.on('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) {
          resolve({ stdout, stderr })
          return
        }
        reject(
          new Error(
            [
              `Embedding command failed: ${command} ${args.join(' ')}`,
              `exitCode=${code}`,
              '----- stdout -----',
              stdout || '<empty>',
              '----- stderr -----',
              stderr || '<empty>'
            ].join('\n')
          )
        )
      })
    })
  }

  /**
   * 为文档生成embedding并存储
   */
  public async indexDocument(
    projectId: string,
    documentId: string,
    documentName: string,
    content: string,
    chunkSize: number = 500,
    chunkOverlap: number = 50
  ): Promise<EmbeddingResult> {
    log.info(`Indexing document: ${documentName}`)
    
    // 将文档内容分块
    const chunks = this.chunkText(content, chunkSize, chunkOverlap)
    log.info(`Split into ${chunks.length} chunks`)
    
    // 为每个chunk生成embedding
    const embeddingChunks: EmbeddingChunk[] = []
    const db = DatabaseService.getInstance()
    db.deleteDocumentVectors(documentId)
    
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]
      
      try {
        const embedding = await this.generateEmbedding(chunk)
        const chunkId = `chunk_${documentId}_${i}`
        
        embeddingChunks.push({
          id: chunkId,
          content: chunk,
          embedding,
          metadata: {
            documentId,
            documentName,
            chunkIndex: i,
            totalChunks: chunks.length
          }
        })

        // 写入 SQLite，触发 FTS/BM25 索引同步
        db.saveDocumentVector(
          chunkId,
          documentId,
          i,
          chunk,
          new Float32Array(embedding)
        )
      } catch (error) {
        log.error(`Failed to generate embedding for chunk ${i}:`, error)
        // 继续处理其他chunks
      }
    }

    // 保存到文件
    await this.saveEmbeddings(projectId, documentId, embeddingChunks)
    
    log.info(`Indexed ${embeddingChunks.length} chunks for document: ${documentName}`)
    
    return {
      documentId,
      chunks: embeddingChunks
    }
  }

  /**
   * 文本分块
   */
  private chunkText(text: string, chunkSize: number, chunkOverlap: number): string[] {
    const chunks: string[] = []
    const sentences = text.split(/(?<=[。！？])\s*/)
    
    let currentChunk = ''
    
    for (const sentence of sentences) {
      if (currentChunk.length + sentence.length <= chunkSize) {
        currentChunk += sentence
      } else {
        if (currentChunk) {
          chunks.push(currentChunk.trim())
        }
        
        // 处理重叠
        if (chunkOverlap > 0 && currentChunk.length > chunkOverlap) {
          currentChunk = currentChunk.slice(-chunkOverlap) + sentence
        } else {
          currentChunk = sentence
        }
      }
    }
    
    if (currentChunk.trim()) {
      chunks.push(currentChunk.trim())
    }
    
    return chunks
  }

  /**
   * 保存embeddings到文件
   */
  private async saveEmbeddings(
    projectId: string,
    documentId: string,
    chunks: EmbeddingChunk[]
  ): Promise<void> {
    const projectDir = ProjectService.getInstance().getProjectDir(projectId)
    const embeddingsDir = join(projectDir, 'embeddings')
    
    if (!existsSync(embeddingsDir)) {
      mkdirSync(embeddingsDir, { recursive: true })
    }
    
    const embeddingsFile = join(embeddingsDir, `${documentId}.json`)
    writeFileSync(embeddingsFile, JSON.stringify(chunks, null, 2), 'utf-8')
  }

  /**
   * 加载项目的所有embeddings
   */
  public async loadEmbeddings(projectId: string): Promise<EmbeddingChunk[]> {
    const projectDir = ProjectService.getInstance().getProjectDir(projectId)
    const embeddingsDir = join(projectDir, 'embeddings')
    
    if (!existsSync(embeddingsDir)) {
      return []
    }
    
    const files = readdirSync(embeddingsDir)
    const allChunks: EmbeddingChunk[] = []
    
    for (const file of files) {
      if (file.endsWith('.json')) {
        const filePath = join(embeddingsDir, file)
        const data = readFileSync(filePath, 'utf-8')
        const chunks = JSON.parse(data) as EmbeddingChunk[]
        allChunks.push(...chunks)
      }
    }
    
    return allChunks
  }

  /**
   * 搜索相关文档
   */
  public async search(
    projectId: string,
    query: string,
    topK: number = 5
  ): Promise<SearchResult[]> {
    if (typeof query !== 'string' || !query.trim()) {
      return []
    }

    log.info(`Searching for: ${query}`)
    
    // 生成查询的embedding
    const queryEmbedding = await this.generateEmbedding(query)
    
    // 加载所有embeddings
    const allChunks = await this.loadEmbeddings(projectId)
    
    if (allChunks.length === 0) {
      log.warn('No embeddings found for project')
      return []
    }

    // 计算相似度
    const results = allChunks.map(chunk => ({
      ...chunk.metadata,
      content: chunk.content,
      score: this.cosineSimilarity(queryEmbedding, chunk.embedding)
    }))
    
    // 排序并返回topK
    results.sort((a, b) => b.score - a.score)
    
    const topResults = results.slice(0, topK)
    
    log.info(`Found ${topResults.length} relevant chunks`)
    
    return topResults.map(r => ({
      documentId: r.documentId,
      documentName: r.documentName,
      content: r.content,
      score: r.score
    }))
  }

  /**
   * 计算余弦相似度
   */
  private cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) {
      return 0
    }
    
    let dotProduct = 0
    let normA = 0
    let normB = 0
    
    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i]
      normA += a[i] * a[i]
      normB += b[i] * b[i]
    }
    
    if (normA === 0 || normB === 0) {
      return 0
    }
    
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
  }

  /**
   * 删除文档的embeddings
   */
  public async deleteEmbeddings(projectId: string, documentId: string): Promise<void> {
    const db = DatabaseService.getInstance()
    db.deleteDocumentVectors(documentId)

    const projectDir = ProjectService.getInstance().getProjectDir(projectId)
    const embeddingsDir = join(projectDir, 'embeddings')
    const embeddingsFile = join(embeddingsDir, `${documentId}.json`)
    
    if (existsSync(embeddingsFile)) {
      const { unlinkSync } = await import('fs')
      unlinkSync(embeddingsFile)
      log.info(`Deleted embeddings for document: ${documentId}`)
    }
  }

  /**
   * 索引整个项目（为所有文档生成embeddings）
   */
  public async indexProject(
    projectId: string,
    documents: { id: string; name: string; content: string | null }[]
  ): Promise<void> {
    log.info(`Indexing project: ${projectId}`)
    
    for (const doc of documents) {
      if (doc.content) {
        await this.indexDocument(projectId, doc.id, doc.name, doc.content)
      }
    }
    
    log.info(`Project indexing complete: ${projectId}`)
  }

  /**
   * 公开的余弦相似度计算方法
   */
  public calculateCosineSimilarity(a: number[], b: number[]): number {
    return this.cosineSimilarity(a, b)
  }
}

export { EmbeddingService }
