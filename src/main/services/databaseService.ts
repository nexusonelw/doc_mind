/**
 * Database Service - SQLite数据库管理
 * 使用better-sqlite3实现本地数据存储
 */
import { app } from 'electron'
import Database from 'better-sqlite3'
import { join, dirname } from 'path'
import { existsSync, mkdirSync } from 'fs'
import log from 'electron-log/main'

export interface Project {
  id: string
  name: string
  description: string
  created_at: string
  updated_at: string
}

export interface Document {
  id: string
  project_id: string
  name: string
  file_path: string
  markdown_path: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  error_message?: string
  size: number
  created_at: string
  updated_at: string
}

export interface ChatMessage {
  id: string
  project_id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  created_at: string
  tool_calls?: string
}

export interface Setting {
  key: string
  value: string
}

class DatabaseService {
  private static instance: DatabaseService
  private db: Database.Database | null = null
  private dbPath: string

  private constructor() {
    const dataDir = join(app.getPath('userData'), 'data')
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true })
    }
    this.dbPath = join(dataDir, 'docmind.db')
  }

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService()
    }
    return DatabaseService.instance
  }

  public initialize(): void {
    if (this.db) {
      return
    }

    try {
      log.info(`Initializing database at: ${this.dbPath}`)
      
      this.db = new Database(this.dbPath)
      this.db.pragma('journal_mode = WAL')
      
      this.createTables()
      this.initializeDefaultSettings()
      
      log.info('Database initialized successfully')
    } catch (error) {
      log.error('Failed to initialize database:', error)
      throw error
    }
  }

  private createTables(): void {
    if (!this.db) return

    // 项目表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `)

    // 文档表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        markdown_path TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        error_message TEXT DEFAULT '',
        size INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      )
    `)
    try {
      this.db.exec(`ALTER TABLE documents ADD COLUMN size INTEGER DEFAULT 0`)
    } catch {
      // ignore when column already exists
    }

    // 聊天消息表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      )
    `)
    try {
      this.db.exec(`ALTER TABLE chat_messages ADD COLUMN tool_calls TEXT`)
    } catch {
      // ignore when column already exists
    }

    // 设置表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `)

    // 向量索引表（存储文档向量）
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS document_vectors (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        vector BLOB NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      )
    `)

    // 创建索引
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_documents_project_id ON documents(project_id);
      CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_project_id ON chat_messages(project_id);
      CREATE INDEX IF NOT EXISTS idx_document_vectors_document_id ON document_vectors(document_id);
    `)

    // 创建FTS5虚拟表用于文档内容全文检索
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS document_fts USING fts5(
        content,
        document_id,
        chunk_index,
        tokenize='porter unicode61'
      )
    `)

    // 创建触发器：在document_vectors插入时同步到FTS5
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS document_vectors_ai AFTER INSERT ON document_vectors BEGIN
        INSERT INTO document_fts(rowid, content, document_id, chunk_index)
        VALUES (NEW.rowid, NEW.content, NEW.document_id, NEW.chunk_index);
      END
    `)

    // 创建触发器：在document_vectors删除时同步到FTS5
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS document_vectors_ad AFTER DELETE ON document_vectors BEGIN
        DELETE FROM document_fts WHERE document_id = OLD.document_id AND chunk_index = OLD.chunk_index;
      END
    `)

    // 创建触发器：在document_vectors更新时同步到FTS5
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS document_vectors_au AFTER UPDATE ON document_vectors BEGIN
        DELETE FROM document_fts WHERE document_id = OLD.document_id AND chunk_index = OLD.chunk_index;
        INSERT INTO document_fts(rowid, content, document_id, chunk_index)
        VALUES (NEW.rowid, NEW.content, NEW.document_id, NEW.chunk_index);
      END
    `)

    log.info('Database tables created successfully')
  }

  private initializeDefaultSettings(): void {
    if (!this.db) return

    const defaultSettings: Record<string, string> = {
      // 大模型设置
      'llm.provider': 'openai',
      'llm.apiUrl': 'https://api.openai.com/v1',
      'llm.apiKey': '',
      'llm.model': 'gpt-4o-mini',
      'llm.temperature': '0.7',
      'llm.maxTokens': '4096',
      
      // 向量模型设置
      'embedding.provider': 'ollama',
      'embedding.model': 'qwen3-embedding:0.6b',
      'embedding.apiUrl': 'http://localhost:11434',
      
      // OCR设置
      'ocr.mode': 'local',
      'ocr.temperature': '0',
      'ocr.repeatPenalty': '3',
      'ocr.cachePrompt': 'false',
      'ocr.contextSize': '8192',
      'ocr.renderDpi': '400',
      'ocr.parallelSlots': '1',
      'ocr.timeout': '300',
      
      // 高级设置
      'advanced.systemPrompt': '你是一个智能助手，请根据提供的文档内容回答用户的问题。',
      'advanced.contextWindow': '10'
    }

    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)
    `)

    for (const [key, value] of Object.entries(defaultSettings)) {
      stmt.run(key, value)
    }
  }

  // ========== 项目操作 ==========
  
  public createProject(project: Project): Project {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT INTO projects (id, name, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    
    stmt.run(project.id, project.name, project.description, project.created_at, project.updated_at)
    return project
  }

  public getProjects(): Project[] {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC')
    return stmt.all() as Project[]
  }

  public getProject(id: string): Project | undefined {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT * FROM projects WHERE id = ?')
    return stmt.get(id) as Project | undefined
  }

  public updateProject(id: string, data: Partial<Project>): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const updates: string[] = []
    const values: any[] = []
    
    if (data.name !== undefined) {
      updates.push('name = ?')
      values.push(data.name)
    }
    if (data.description !== undefined) {
      updates.push('description = ?')
      values.push(data.description)
    }
    updates.push('updated_at = ?')
    values.push(new Date().toISOString())
    values.push(id)
    
    const stmt = this.db.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`)
    stmt.run(...values)
  }

  public deleteProject(id: string): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('DELETE FROM projects WHERE id = ?')
    stmt.run(id)
  }

  // ========== 文档操作 ==========
  
  public createDocument(doc: Document): Document {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT INTO documents (id, project_id, name, file_path, markdown_path, status, error_message, size, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    
    stmt.run(
      doc.id, doc.project_id, doc.name, doc.file_path, 
      doc.markdown_path, doc.status, doc.error_message || '',
      doc.size,
      doc.created_at, doc.updated_at
    )
    return doc
  }

  public getDocuments(projectId: string): Document[] {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT * FROM documents WHERE project_id = ? ORDER BY created_at DESC')
    return stmt.all(projectId) as Document[]
  }

  public getDocument(id: string): Document | undefined {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT * FROM documents WHERE id = ?')
    return stmt.get(id) as Document | undefined
  }

  public updateDocument(id: string, data: Partial<Document>): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const updates: string[] = []
    const values: any[] = []
    
    if (data.name !== undefined) {
      updates.push('name = ?')
      values.push(data.name)
    }
    if (data.file_path !== undefined) {
      updates.push('file_path = ?')
      values.push(data.file_path)
    }
    if (data.markdown_path !== undefined) {
      updates.push('markdown_path = ?')
      values.push(data.markdown_path)
    }
    if (data.status !== undefined) {
      updates.push('status = ?')
      values.push(data.status)
    }
    if (data.error_message !== undefined) {
      updates.push('error_message = ?')
      values.push(data.error_message)
    }
    if (data.size !== undefined) {
      updates.push('size = ?')
      values.push(data.size)
    }
    
    updates.push('updated_at = ?')
    values.push(new Date().toISOString())
    values.push(id)
    
    const stmt = this.db.prepare(`UPDATE documents SET ${updates.join(', ')} WHERE id = ?`)
    stmt.run(...values)
  }

  public deleteDocument(id: string): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('DELETE FROM documents WHERE id = ?')
    stmt.run(id)
  }

  // ========== 聊天消息操作 ==========
  
  public createChatMessage(message: ChatMessage): ChatMessage {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT INTO chat_messages (id, project_id, role, content, created_at, tool_calls)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    
    stmt.run(
      message.id,
      message.project_id,
      message.role,
      message.content,
      message.created_at,
      message.tool_calls || null
    )
    return message
  }

  public getChatMessages(projectId: string, limit: number = 100): ChatMessage[] {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      SELECT * FROM chat_messages 
      WHERE project_id = ? 
      ORDER BY created_at ASC 
      LIMIT ?
    `)
    return stmt.all(projectId, limit) as ChatMessage[]
  }

  public clearChatMessages(projectId: string): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('DELETE FROM chat_messages WHERE project_id = ?')
    stmt.run(projectId)
  }

  // ========== 设置操作 ==========
  
  public getSetting(key: string): string | undefined {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT value FROM settings WHERE key = ?')
    const result = stmt.get(key) as Setting | undefined
    return result?.value
  }

  public getAllSettings(): Record<string, string> {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT * FROM settings')
    const rows = stmt.all() as Setting[]
    
    const settings: Record<string, string> = {}
    for (const row of rows) {
      settings[row.key] = row.value
    }
    return settings
  }

  public setSetting(key: string, value: string): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)
    `)
    stmt.run(key, value)
  }

  public setSettings(settings: Record<string, string>): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)
    `)
    
    const transaction = this.db.transaction(() => {
      for (const [key, value] of Object.entries(settings)) {
        stmt.run(key, value)
      }
    })
    
    transaction()
  }

  // ========== 向量操作 ==========
  
  public saveDocumentVector(id: string, documentId: string, chunkIndex: number, content: string, vector: Float32Array): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      INSERT INTO document_vectors (id, document_id, chunk_index, content, vector, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    
    // 将Float32Array转换为Buffer
    const vectorBuffer = Buffer.from(vector.buffer)
    
    stmt.run(id, documentId, chunkIndex, content, vectorBuffer, new Date().toISOString())
  }

  public getDocumentVectors(documentId: string): Array<{ id: string; chunk_index: number; content: string; vector: Float32Array }> {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      SELECT id, chunk_index, content, vector FROM document_vectors 
      WHERE document_id = ? 
      ORDER BY chunk_index
    `)
    
    const rows = stmt.all(documentId) as Array<{ id: string; chunk_index: number; content: string; vector: Buffer }>
    
    return rows.map(row => ({
      id: row.id,
      chunk_index: row.chunk_index,
      content: row.content,
      vector: new Float32Array(
        row.vector.buffer,
        row.vector.byteOffset,
        row.vector.byteLength / Float32Array.BYTES_PER_ELEMENT
      )
    }))
  }

  public deleteDocumentVectors(documentId: string): void {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('DELETE FROM document_vectors WHERE document_id = ?')
    stmt.run(documentId)
  }

  public getAllVectors(): Array<{ id: string; document_id: string; chunk_index: number; content: string; vector: Float32Array }> {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare(`
      SELECT dv.id, dv.document_id, dv.chunk_index, dv.content, dv.vector
      FROM document_vectors dv
      ORDER BY dv.document_id, dv.chunk_index
    `)
    
    const rows = stmt.all() as Array<{ id: string; document_id: string; chunk_index: number; content: string; vector: Buffer }>
    
    return rows.map(row => ({
      id: row.id,
      document_id: row.document_id,
      chunk_index: row.chunk_index,
      content: row.content,
      vector: new Float32Array(
        row.vector.buffer,
        row.vector.byteOffset,
        row.vector.byteLength / Float32Array.BYTES_PER_ELEMENT
      )
    }))
  }

  // ========== 工具方法 ==========
  
  public getDocumentCount(projectId: string): number {
    if (!this.db) throw new Error('Database not initialized')
    
    const stmt = this.db.prepare('SELECT COUNT(*) as count FROM documents WHERE project_id = ?')
    const result = stmt.get(projectId) as { count: number }
    return result.count
  }

  // ========== BM25全文搜索 ==========

  /**
   * 使用BM25算法搜索文档内容
   * @param query 搜索关键词
   * @param projectId 项目ID（可选）
   * @param limit 返回结果数量限制
   */
  public searchBM25(
    query: string, 
    projectId?: string, 
    limit: number = 10
  ): Array<{
    document_id: string
    chunk_index: number
    content: string
    rank: number
  }> {
    if (!this.db) {
      log.error('Database not initialized')
      return []
    }

    try {
      let sql = ''
      let params: any[] = []

      if (projectId) {
        // 关联项目表进行过滤
        sql = `
          SELECT 
            dv.document_id,
            dv.chunk_index,
            dv.content,
            bm25(document_fts) as rank
          FROM document_fts dv
          INNER JOIN documents d ON dv.document_id = d.id
          WHERE document_fts MATCH ?
            AND d.project_id = ?
          ORDER BY rank
          LIMIT ?
        `
        params = [query, projectId, limit]
      } else {
        sql = `
          SELECT 
            document_id,
            chunk_index,
            content,
            bm25(document_fts) as rank
          FROM document_fts
          WHERE document_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `
        params = [query, limit]
      }

      const stmt = this.db.prepare(sql)
      const results = stmt.all(...params) as any[]

      log.info(`BM25 search: query="${query}", projectId=${projectId}, results=${results.length}`)

      return results.map(row => ({
        document_id: row.document_id,
        chunk_index: row.chunk_index,
        content: row.content,
        rank: Math.abs(row.rank) // BM25分数为负值，取绝对值
      }))
    } catch (error) {
      log.error('BM25 search error:', error)
      return []
    }
  }

  /**
   * 混合搜索（BM25 + 向量相似度）
   * @param query 搜索关键词
   * @param queryVector 查询向量
   * @param projectId 项目ID（可选）
   * @param limit 返回结果数量限制
   * @param alpha BM25权重（0-1），向量权重为 1-alpha
   */
  public searchHybrid(
    query: string, 
    queryVector: number[], 
    projectId?: string, 
    limit: number = 10,
    alpha: number = 0.5
  ): Array<{
    document_id: string
    chunk_index: number
    content: string
    bm25_score: number
    vector_score: number
    combined_score: number
  }> {
    if (!this.db) {
      log.error('Database not initialized')
      return []
    }

    try {
      // 1. 获取BM25搜索结果
      const bm25Results = this.searchBM25(query, projectId, limit * 2)
      
      if (bm25Results.length === 0) {
        log.info('No BM25 results found')
        return []
      }

      // 2. 获取向量搜索结果
      const vectorResults = this.searchVectors(
        queryVector, 
        projectId, 
        limit * 2
      )

      // 3. 合并结果
      const resultMap = new Map<string, {
        document_id: string
        chunk_index: number
        content: string
        bm25_score: number
        vector_score: number
      }>()

      // 添加BM25结果
      for (const r of bm25Results) {
        const key = `${r.document_id}_${r.chunk_index}`
        resultMap.set(key, {
          document_id: r.document_id,
          chunk_index: r.chunk_index,
          content: r.content,
          bm25_score: r.rank,
          vector_score: 0
        })
      }

      // 添加向量结果
      for (const r of vectorResults) {
        const key = `${r.document_id}_${r.chunk_index}`
        if (resultMap.has(key)) {
          const existing = resultMap.get(key)!
          existing.vector_score = r.score
        } else {
          resultMap.set(key, {
            document_id: r.document_id,
            chunk_index: r.chunk_index,
            content: r.content,
            bm25_score: 0,
            vector_score: r.score
          })
        }
      }

      // 4. 计算综合分数并排序
      const results = Array.from(resultMap.values())
        .map(r => {
          // 归一化分数
          const maxBm25 = Math.max(...results.map(x => x.bm25_score), 1)
          const maxVector = Math.max(...results.map(x => x.vector_score), 1)
          
          const normalizedBm25 = r.bm25_score / maxBm25
          const normalizedVector = r.vector_score / maxVector
          
          return {
            ...r,
            bm25_score: normalizedBm25,
            vector_score: normalizedVector,
            combined_score: alpha * normalizedBm25 + (1 - alpha) * normalizedVector
          }
        })
        .sort((a, b) => b.combined_score - a.combined_score)
        .slice(0, limit)

      log.info(`Hybrid search: query="${query}", results=${results.length}`)

      return results
    } catch (error) {
      log.error('Hybrid search error:', error)
      return []
    }
  }

  /**
   * 向量相似度搜索（内部方法）
   */
  private searchVectors(
    queryVector: number[], 
    projectId?: string, 
    limit: number = 10
  ): Array<{
    document_id: string
    chunk_index: number
    content: string
    score: number
  }> {
    if (!this.db) return []

    try {
      // 获取所有向量记录
      let sql = ''
      let params: any[] = []

      if (projectId) {
        sql = `
          SELECT dv.document_id, dv.chunk_index, dv.content, dv.vector
          FROM document_vectors dv
          INNER JOIN documents d ON dv.document_id = d.id
          WHERE d.project_id = ?
        `
        params = [projectId]
      } else {
        sql = `SELECT document_id, chunk_index, content, vector FROM document_vectors`
        params = []
      }

      const stmt = this.db.prepare(sql)
      const rows = stmt.all(...params) as any[]

      // 计算余弦相似度
      const results = rows
        .map(row => {
          const buffer = row.vector as Buffer
          const floatArray = new Float32Array(
            buffer.buffer,
            buffer.byteOffset,
            buffer.byteLength / Float32Array.BYTES_PER_ELEMENT
          )
          const storedVector = Array.from(floatArray)
          const similarity = this.cosineSimilarity(queryVector, storedVector)
          return {
            document_id: row.document_id,
            chunk_index: row.chunk_index,
            content: row.content,
            score: similarity
          }
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)

      return results
    } catch (error) {
      log.error('Vector search error:', error)
      return []
    }
  }

  /**
   * 计算余弦相似度
   */
  private cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) return 0
    
    let dotProduct = 0
    let normA = 0
    let normB = 0
    
    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i]
      normA += a[i] * a[i]
      normB += b[i] * b[i]
    }
    
    if (normA === 0 || normB === 0) return 0
    
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
  }

  public close(): void {
    if (this.db) {
      this.db.close()
      this.db = null
      log.info('Database closed')
    }
  }

  /**
   * 执行SQL语句（用于BM25服务等需要直接执行SQL的场景）
   */
  public exec(sql: string): void {
    if (!this.db) {
      throw new Error('Database not initialized')
    }
    this.db.exec(sql)
  }

  /**
   * 准备SQL语句（用于BM25服务等需要预编译SQL的场景）
   */
  public prepare(sql: string): Database.Statement {
    if (!this.db) {
      throw new Error('Database not initialized')
    }
    return this.db.prepare(sql)
  }
}

export { DatabaseService }
