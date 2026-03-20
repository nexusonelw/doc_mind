/**
 * MCP Service - Model Context Protocol 工具服务
 * 实现知识库查询工具，支持模型连续调用工具
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync } from 'fs'
import log from 'electron-log/main'
import { v4 as uuidv4 } from 'uuid'
import { EmbeddingService, SearchResult } from './embeddingService'
import { BM25Service, BM25SearchResult, HybridSearchResult } from './bm25Service'
import { DocumentService } from './documentService'
import { ProjectService } from './projectService'

/**
 * MCP工具定义
 */
export interface MCPTool {
  name: string
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, {
      type: string
      description: string
      enum?: string[]
    }>
    required: string[]
  }
}

/**
 * MCP工具调用请求
 */
export interface MCPToolCall {
  id: string
  name: string
  arguments: Record<string, any>
}

/**
 * MCP工具调用结果
 */
export interface MCPToolResult {
  toolCallId: string
  name: string
  content: string
  success: boolean
  error?: string
}

/**
 * MCP会话
 */
export interface MCPSession {
  id: string
  projectId: string
  toolCalls: MCPToolCall[]
  toolResults: MCPToolResult[]
  maxIterations: number
  currentIteration: number
}

/**
 * 知识库查询参数
 */
export interface KnowledgeBaseQueryParams {
  query: string
  searchType?: 'vector' | 'bm25' | 'hybrid'
  topK?: number
  filters?: {
    documentIds?: string[]
    dateRange?: { start: string; end: string }
  }
}

/**
 * 知识库查询结果
 */
export interface KnowledgeBaseQueryResult {
  results: HybridSearchResult[] | SearchResult[] | BM25SearchResult[]
  totalResults: number
  searchType: string
  query: string
}

class MCPService {
  private static instance: MCPService
  private sessions: Map<string, MCPSession> = new Map()
  private tools: Map<string, MCPTool> = new Map()

  private constructor() {
    this.registerTools()
  }

  public static getInstance(): MCPService {
    if (!MCPService.instance) {
      MCPService.instance = new MCPService()
    }
    return MCPService.instance
  }

  /**
   * 注册所有工具
   */
  private registerTools(): void {
    // 知识库查询工具
    this.tools.set('queryKnowledgeBase', {
      name: 'queryKnowledgeBase',
      description: '查询知识库中的文档内容，支持向量检索、BM25检索和混合检索。用于回答用户关于文档内容的问题。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '查询内容，可以是问题或关键词'
          },
          searchType: {
            type: 'string',
            description: '检索类型：vector（向量检索）、bm25（关键词检索）、hybrid（混合检索）',
            enum: ['vector', 'bm25', 'hybrid']
          },
          topK: {
            type: 'number',
            description: '返回结果数量，默认5条'
          }
        },
        required: ['query']
      }
    })

    // 获取文档详情工具
    this.tools.set('getDocumentDetail', {
      name: 'getDocumentDetail',
      description: '获取指定文档的详细内容',
      parameters: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: '文档ID'
          }
        },
        required: ['documentId']
      }
    })

    // 列出项目文档工具
    this.tools.set('listProjectDocuments', {
      name: 'listProjectDocuments',
      description: '列出项目中的所有文档',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: '文档状态过滤：all（全部）、completed（已完成）、processing（处理中）、failed（失败）',
            enum: ['all', 'completed', 'processing', 'failed']
          }
        },
        required: []
      }
    })

    // 搜索文档工具
    this.tools.set('searchDocuments', {
      name: 'searchDocuments',
      description: '搜索文档标题和文件名',
      parameters: {
        type: 'object',
        properties: {
          keyword: {
            type: 'string',
            description: '搜索关键词'
          }
        },
        required: ['keyword']
      }
    })

    log.info('MCP tools registered:', Array.from(this.tools.keys()))
  }

  /**
   * 获取所有可用工具
   */
  public getAvailableTools(): MCPTool[] {
    return Array.from(this.tools.values())
  }

  /**
   * 获取工具定义（用于LLM）
   */
  public getToolsForLLM(): any[] {
    return this.getAvailableTools().map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }))
  }

  /**
   * 创建MCP会话
   */
  public createSession(projectId: string, maxIterations: number = 5): MCPSession {
    const session: MCPSession = {
      id: uuidv4(),
      projectId,
      toolCalls: [],
      toolResults: [],
      maxIterations,
      currentIteration: 0
    }
    
    this.sessions.set(session.id, session)
    log.info(`MCP session created: ${session.id} for project: ${projectId}`)
    
    return session
  }

  /**
   * 执行工具调用
   */
  public async executeToolCall(
    sessionId: string,
    toolCall: MCPToolCall
  ): Promise<MCPToolResult> {
    const session = this.sessions.get(sessionId)
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`)
    }

    session.toolCalls.push(toolCall)
    session.currentIteration++

    const tool = this.tools.get(toolCall.name)
    if (!tool) {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        content: '',
        success: false,
        error: `Tool not found: ${toolCall.name}`
      }
    }

    try {
      let result: string

      switch (toolCall.name) {
        case 'queryKnowledgeBase':
          result = await this.queryKnowledgeBase(session.projectId, toolCall.arguments)
          break
        case 'getDocumentDetail':
          result = await this.getDocumentDetail(toolCall.arguments.documentId)
          break
        case 'listProjectDocuments':
          result = await this.listProjectDocuments(session.projectId, toolCall.arguments)
          break
        case 'searchDocuments':
          result = await this.searchDocuments(session.projectId, toolCall.arguments)
          break
        default:
          throw new Error(`Unknown tool: ${toolCall.name}`)
      }

      const toolResult: MCPToolResult = {
        toolCallId: toolCall.id,
        name: toolCall.name,
        content: result,
        success: true
      }

      session.toolResults.push(toolResult)
      log.info(`Tool executed: ${toolCall.name}`)
      
      return toolResult
    } catch (error) {
      const toolResult: MCPToolResult = {
        toolCallId: toolCall.id,
        name: toolCall.name,
        content: '',
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
      
      session.toolResults.push(toolResult)
      log.error(`Tool execution failed: ${toolCall.name}`, error)
      
      return toolResult
    }
  }

  /**
   * 执行多个工具调用
   */
  public async executeToolCalls(
    sessionId: string,
    toolCalls: MCPToolCall[]
  ): Promise<MCPToolResult[]> {
    const results: MCPToolResult[] = []
    
    for (const toolCall of toolCalls) {
      const result = await this.executeToolCall(sessionId, toolCall)
      results.push(result)
    }
    
    return results
  }

  /**
   * 检查是否还可以继续执行工具
   */
  public canContinue(sessionId: string): boolean {
    const session = this.sessions.get(sessionId)
    if (!session) return false
    return session.currentIteration < session.maxIterations
  }

  /**
   * 获取会话历史
   */
  public getSessionHistory(sessionId: string): {
    toolCalls: MCPToolCall[]
    toolResults: MCPToolResult[]
  } | null {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    
    return {
      toolCalls: session.toolCalls,
      toolResults: session.toolResults
    }
  }

  /**
   * 清理会话
   */
  public cleanupSession(sessionId: string): void {
    this.sessions.delete(sessionId)
    log.info(`MCP session cleaned up: ${sessionId}`)
  }

  // ========== 工具实现 ==========

  /**
   * 查询知识库
   */
  private async queryKnowledgeBase(
    projectId: string,
    params: KnowledgeBaseQueryParams
  ): Promise<string> {
    const { query, searchType = 'hybrid', topK = 5 } = params

    if (typeof query !== 'string' || !query.trim()) {
      return '查询失败：参数 query 是必填项，且必须为非空字符串。'
    }
    
    log.info(`Querying knowledge base: ${query} (type: ${searchType})`)
    
    let results: HybridSearchResult[] | SearchResult[] | BM25SearchResult[]
    
    switch (searchType) {
      case 'vector': {
        results = await EmbeddingService.getInstance().search(projectId, query, topK)
        break
      }
      case 'bm25': {
        results = BM25Service.getInstance().search(query, projectId, topK)
        break
      }
      case 'hybrid':
      default: {
        // 向量检索
        const vectorResults = await EmbeddingService.getInstance().search(projectId, query, topK * 2)

        results = BM25Service.getInstance().hybridSearch(
          query,
          vectorResults.map(r => ({ documentId: r.documentId, score: r.score })),
          projectId,
          topK,
          0.3
        )
        break
      }
    }
    
    if (results.length === 0) {
      return '未找到相关文档内容。'
    }
    
    // 格式化结果
    const formatted = results.map((r, i) => {
      const source = r as HybridSearchResult
      let score = ''
      if (source.combinedScore !== undefined) {
        score = `(综合相似度: ${(source.combinedScore * 100).toFixed(1)}%)`
      } else if (source.score !== undefined) {
        score = `(相似度: ${(source.score * 100).toFixed(1)}%)`
      }
      
      return `[${i + 1}] ${r.documentName} ${score}\n${r.content.substring(0, 300)}${r.content.length > 300 ? '...' : ''}`
    }).join('\n\n')
    
    return `找到 ${results.length} 条相关文档内容：\n\n${formatted}`
  }

  /**
   * 获取文档详情
   */
  private async getDocumentDetail(documentId: string): Promise<string> {
    if (typeof documentId !== 'string' || !documentId.trim()) {
      return '查询失败：参数 documentId 是必填项。'
    }

    const doc = DocumentService.getInstance().getDocument(documentId)
    
    if (!doc) {
      return `未找到文档: ${documentId}`
    }
    
    if (!existsSync(doc.markdownPath)) {
      return `文档内容尚未处理完成: ${doc.name}`
    }
    
    const content = readFileSync(doc.markdownPath, 'utf-8')
    
    return `文档: ${doc.name}\n状态: ${doc.status}\n大小: ${(doc.size / 1024).toFixed(2)} KB\n\n内容:\n${content.substring(0, 2000)}${content.length > 2000 ? '\n\n...(内容已截断)' : ''}`
  }

  /**
   * 列出项目文档
   */
  private async listProjectDocuments(
    projectId: string,
    params: { status?: string }
  ): Promise<string> {
    const documents = DocumentService.getInstance().listDocuments(projectId)
    
    let filtered = documents
    if (params.status && params.status !== 'all') {
      filtered = documents.filter(d => d.status === params.status)
    }
    
    if (filtered.length === 0) {
      return '项目中暂无文档。'
    }
    
    const formatted = filtered.map((d, i) => {
      const statusEmoji = {
        completed: '✅',
        processing: '🔄',
        pending: '⏳',
        failed: '❌'
      }[d.status] || '❓'
      
      return `[${i + 1}] ${statusEmoji} ${d.name} (${(d.size / 1024).toFixed(2)} KB)`
    }).join('\n')
    
    return `项目共有 ${filtered.length} 个文档：\n\n${formatted}`
  }

  /**
   * 搜索文档
   */
  private async searchDocuments(
    projectId: string,
    params: { keyword: string }
  ): Promise<string> {
    const { keyword } = params
    if (typeof keyword !== 'string' || !keyword.trim()) {
      return '查询失败：参数 keyword 是必填项。'
    }

    const documents = DocumentService.getInstance().listDocuments(projectId)
    
    const matched = documents.filter(d => 
      d.name.toLowerCase().includes(keyword.toLowerCase())
    )
    
    if (matched.length === 0) {
      return `未找到包含 "${keyword}" 的文档。`
    }
    
    const formatted = matched.map((d, i) => {
      return `[${i + 1}] ${d.name} (${d.status})`
    }).join('\n')
    
    return `找到 ${matched.length} 个匹配文档：\n\n${formatted}`
  }
}

export { MCPService }
