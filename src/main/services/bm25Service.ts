/**
 * BM25 Service - BM25文本检索服务
 * 基于SQLite FTS5实现全文检索
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'
import log from 'electron-log/main'
import { DatabaseService } from './databaseService'

export interface BM25Document {
  id: string
  documentId: string
  content: string
  title?: string
}

export interface BM25SearchResult {
  documentId: string
  documentName: string
  content: string
  score: number
  highlights: string[]
}

class BM25Service {
  private static instance: BM25Service
  private initialized: boolean = false

  private constructor() {}

  public static getInstance(): BM25Service {
    if (!BM25Service.instance) {
      BM25Service.instance = new BM25Service()
    }
    return BM25Service.instance
  }

  /**
   * 初始化BM25服务
   * 创建FTS5虚拟表用于全文检索
   */
  public initialize(): void {
    if (this.initialized) return

    try {
      // FTS table and triggers are handled by DatabaseService
      this.initialized = true
      log.info('BM25 service initialized successfully')
    } catch (error) {
      log.error('Failed to initialize BM25 service:', error)
      throw error
    }
  }

  /**
   * 添加文档到BM25索引
   */
  public addDocument(documentId: string, content: string): void {
    try {
      const db = DatabaseService.getInstance()

      // 插入到FTS表
      db.prepare(
        'INSERT INTO document_fts(content, document_id, chunk_index) VALUES (?, ?, ?)'
      ).run(content, documentId, 0)

      log.info(`Added document to BM25 index: ${documentId}`)
    } catch (error) {
      log.error(`Failed to add document to BM25 index: ${documentId}`, error)
      throw error
    }
  }

  /**
   * 从BM25索引删除文档
   */
  public removeDocument(documentId: string): void {
    try {
      const db = DatabaseService.getInstance()
      db.prepare('DELETE FROM document_fts WHERE document_id = ?').run(documentId)
      log.info(`Removed document from BM25 index: ${documentId}`)
    } catch (error) {
      log.error(`Failed to remove document from BM25 index: ${documentId}`, error)
      throw error
    }
  }

  /**
   * 更新BM25索引中的文档
   */
  public updateDocument(documentId: string, content: string): void {
    try {
      const db = DatabaseService.getInstance()
      
      // 删除旧索引
      db.prepare('DELETE FROM document_fts WHERE document_id = ?').run(documentId)

      // 插入新索引
      db.prepare(
        'INSERT INTO document_fts(content, document_id, chunk_index) VALUES (?, ?, ?)'
      ).run(content, documentId, 0)

      log.info(`Updated document in BM25 index: ${documentId}`)
    } catch (error) {
      log.error(`Failed to update document in BM25 index: ${documentId}`, error)
      throw error
    }
  }

  /**
   * 搜索文档（BM25排序）
   * @param query 搜索查询
   * @param projectId 项目ID（可选，用于限定搜索范围）
   * @param topK 返回结果数量
   */
  public search(
    query: string, 
    projectId?: string, 
    topK: number = 5
  ): BM25SearchResult[] {
    try {
      if (typeof query !== 'string' || !query.trim()) {
        return []
      }

      const db = DatabaseService.getInstance()

      // 清理查询字符串，移除特殊字符
      const cleanQuery = query
        .replace(/[^\w\s\u4e00-\u9fa5]/g, ' ')
        .trim()
      
      if (!cleanQuery) {
        return []
      }

      let results: BM25SearchResult[] = []

      if (projectId) {
        // 在指定项目中搜索，使用BM25排序
        const stmt = db.prepare(`
          SELECT 
            fts.document_id as documentId,
            d.name as documentName,
            fts.content,
            rank as score
          FROM document_fts fts
          JOIN documents d ON fts.document_id = d.id
          WHERE document_fts MATCH ? AND d.project_id = ?
          ORDER BY rank
          LIMIT ?
        `)
        
        const rows = stmt.all(cleanQuery, projectId, topK) as {
          documentId: string
          documentName: string
          content: string
          score: number
        }[]

        results = rows.map(row => ({
          documentId: row.documentId,
          documentName: row.documentName,
          content: row.content,
          score: Math.abs(row.score), // BM25 rank是负数，取绝对值
          highlights: this.extractHighlights(row.content, cleanQuery)
        }))
      } else {
        // 全局搜索，使用BM25排序
        const stmt = db.prepare(`
          SELECT 
            fts.document_id as documentId,
            d.name as documentName,
            fts.content,
            rank as score
          FROM document_fts fts
          JOIN documents d ON fts.document_id = d.id
          WHERE document_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `)
        
        const rows = stmt.all(cleanQuery, topK) as {
          documentId: string
          documentName: string
          content: string
          score: number
        }[]

        results = rows.map(row => ({
          documentId: row.documentId,
          documentName: row.documentName,
          content: row.content,
          score: Math.abs(row.score),
          highlights: this.extractHighlights(row.content, cleanQuery)
        }))
      }

      log.info(`BM25 search completed: "${query}" found ${results.length} results`)
      return results
    } catch (error) {
      log.error('BM25 search failed:', error)
      return []
    }
  }

  /**
   * 混合搜索：BM25 + 向量检索
   * 使用RRF (Reciprocal Rank Fusion) 融合两种检索结果
   */
  public hybridSearch(
    query: string,
    vectorResults: { documentId: string; score: number }[],
    projectId?: string,
    topK: number = 5,
    bm25Weight: number = 0.5
  ): BM25SearchResult[] {
    try {
      if (typeof query !== 'string' || !query.trim()) {
        return []
      }

      // 获取BM25结果
      const bm25Results = this.search(query, projectId, topK * 2)
      
      // 创建文档ID到排名的映射
      const bm25Ranks = new Map<string, number>()
      bm25Results.forEach((result, index) => {
        bm25Ranks.set(result.documentId, index + 1)
      })

      const vectorRanks = new Map<string, number>()
      vectorResults.forEach((result, index) => {
        vectorRanks.set(result.documentId, index + 1)
      })

      // 获取所有唯一的文档ID
      const allDocIds = new Set<string>([
        ...bm25Results.map(r => r.documentId),
        ...vectorResults.map(r => r.documentId)
      ])

      // 使用RRF计算融合分数
      // RRF公式: score = Σ 1/(k + rank)
      const k = 60 // RRF常数
      const fusedResults: { result: BM25SearchResult; score: number }[] = []

      for (const docId of allDocIds) {
        const bm25Result = bm25Results.find(r => r.documentId === docId)
        const bm25Rank = bm25Ranks.get(docId) || Infinity
        const vectorRank = vectorRanks.get(docId) || Infinity

        // 计算RRF分数
        const bm25Score = bm25Rank === Infinity ? 0 : 1 / (k + bm25Rank)
        const vectorScore = vectorRank === Infinity ? 0 : 1 / (k + vectorRank)

        // 加权融合
        const fusedScore = bm25Weight * bm25Score + (1 - bm25Weight) * vectorScore

        if (bm25Result) {
          fusedResults.push({
            result: bm25Result,
            score: fusedScore
          })
        }
      }

      // 按融合分数排序
      fusedResults.sort((a, b) => b.score - a.score)

      // 返回topK结果
      return fusedResults.slice(0, topK).map(item => ({
        ...item.result,
        score: item.score
      }))
    } catch (error) {
      log.error('Hybrid search failed:', error)
      return []
    }
  }

  /**
   * 重建BM25索引
   */
  public rebuildIndex(): void {
    try {
      const db = DatabaseService.getInstance()
      
      // 删除旧索引
      db.exec('DELETE FROM document_fts')
      
      // 从document_vectors表重建索引
      const stmt = db.prepare(`
        INSERT INTO document_fts(rowid, content, document_id, chunk_index)
        SELECT rowid, content, document_id, chunk_index
        FROM document_vectors
      `)
      stmt.run()

      log.info('BM25 index rebuilt successfully')
    } catch (error) {
      log.error('Failed to rebuild BM25 index:', error)
      throw error
    }
  }

  /**
   * 获取索引统计信息
   */
  public getStats(): { documentCount: number; indexSize: number } {
    try {
      const db = DatabaseService.getInstance()
      
      const countResult = db.prepare('SELECT COUNT(DISTINCT document_id) as count FROM document_fts').get() as { count: number }
      
      // 获取索引大小（近似值）
      const sizeResult = db.prepare("SELECT page_count * page_size as size FROM pragma_page_count(), pragma_page_size()").get() as { size: number } | undefined

      return {
        documentCount: countResult?.count || 0,
        indexSize: sizeResult?.size || 0
      }
    } catch (error) {
      log.error('Failed to get BM25 stats:', error)
      return { documentCount: 0, indexSize: 0 }
    }
  }

  /**
   * 提取高亮片段
   */
  private extractHighlights(content: string, query: string): string[] {
    const highlights: string[] = []
    const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 0)
    
    if (queryWords.length === 0) return highlights

    // 将内容分割成句子
    const sentences = content.split(/[。！？.!?]/).filter(s => s.trim().length > 0)
    
    for (const sentence of sentences) {
      const lowerSentence = sentence.toLowerCase()
      // 如果句子包含查询词，添加到高亮
      if (queryWords.some(word => lowerSentence.includes(word))) {
        const trimmed = sentence.trim()
        if (trimmed.length > 10) {
          highlights.push(trimmed.length > 200 ? trimmed.substring(0, 200) + '...' : trimmed)
        }
        if (highlights.length >= 3) break
      }
    }

    return highlights
  }
}

export { BM25Service }
