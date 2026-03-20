/**
 * MCP Tool Service - Model Context Protocol 工具服务
 * 提供知识库查询工具，支持模型连续调用
 */
import { app } from 'electron'
import log from 'electron-log/main'
import { EmbeddingService, SearchResult } from './embeddingService'
import { BM25Service, BM25SearchResult } from './bm25Service'
import { DatabaseService } from './databaseService'

// 工具调用结果
export interface ToolCallResult {
  success: boolean
  data?: any
  error?: string
}

// 知识库查询参数
export interface KnowledgeBaseQueryParams {
  query: string
  projectId?: string
  topK?: number
  searchType?: 'vector' | 'bm25' | 'hybrid'
  filters?: {
    documentIds?: string[]
    dateRange?: { start: string; end: string }
  }
}

// 知识库查询结果
export interface KnowledgeBaseQueryResult {
  results: {
    documentId: string
    documentName: string
    content: string
    score: number
    highlights?: string[]
  }[]
  totalCount: number
  searchType: string
  query: string
}

// MCP工具定义
export interface MCPTool {
  name: string
  description: string
  parameters: {
    type: string
    properties: Record<string, any>
    required: string[]
  }
  execute: (params: any) => Promise<ToolCallResult>
}

class MCPToolService {
  private static instance: MCPToolService
  private tools: Map<string, MCPTool> = new Map()
  private toolCallHistory: { tool: string; params: any; result: ToolCallResult; timestamp: string }[] = []
  private maxHistorySize: number = 100

  private constructor() {
    this.registerDefaultTools()
  }

  public static getInstance(): MCPToolService {
    if (!MCPToolService.instance) {
      MCPToolService.instance = new MCPToolService()
    }
    return MCPToolService.instance
  }

  /**
   * 注册默认工具
   */
  private registerDefaultTools(): void {
    // 知识库查询工具
    this.registerTool({
      name: 'knowledge_base_query',
      description: '查询当前项目知识库中的相关文档内容。当用户询问与文档相关的问题时，应主动调用此工具获取上下文信息。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '查询内容。请从用户问题中提炼出最核心的关键词或自然语言搜索词。'
          },
          topK: {
            type: 'number',
            description: '返回的最相关结果片段数量，默认建议为 5。'
          },
          searchType: {
            type: 'string',
            enum: ['vector', 'bm25', 'hybrid'],
            description: '搜索类型：vector(语义向量检索)，bm25(关键词全文检索)，hybrid(混合检索)。默认推荐 hybrid。'
          }
        },
        required: ['query']
      },
      execute: async (params: KnowledgeBaseQueryParams) => {
        return await this.executeKnowledgeBaseQuery(params)
      }
    })

    // 文档列表查询工具
    this.registerTool({
      name: 'list_documents',
      description: '获取当前项目中的所有文档列表。可用于了解知识库中有哪些文件。',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['completed', 'all'],
            description: '文档状态过滤，默认使用 completed 以获取处理完成的文档。'
          }
        },
        required: []
      },
      execute: async (params: { projectId: string; status?: string }) => {
        return await this.executeListDocuments(params)
      }
    })

    // 获取特定文档内容工具
    this.registerTool({
      name: 'get_document_content',
      description: '获取特定文档的完整内容。当需要查看某个文档的详细全文时使用。',
      parameters: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: '需要查看的文档的 ID（可从 knowledge_base_query 或 list_documents 结果中获取）。'
          }
        },
        required: ['documentId']
      },
      execute: async (params: { documentId: string }) => {
        return await this.executeGetDocumentContent(params)
      }
    })

    // 多轮查询工具 - 支持连续查询
    this.registerTool({
      name: 'multi_step_query',
      description: '执行多维度的知识库查询。当你需要从多个角度查询多个关键词时，使用此工具可一次性获得综合结果。',
      parameters: {
        type: 'object',
        properties: {
          queries: {
            type: 'array',
            items: { type: 'string' },
            description: '多个查询语句数组，每个查询将从不同角度检索信息。'
          },
          topK: {
            type: 'number',
            description: '每个查询返回的结果数量，默认为 3。'
          }
        },
        required: ['queries']
      },
      execute: async (params: { queries: string[]; projectId?: string; topK?: number }) => {
        return await this.executeMultiStepQuery(params)
      }
    })

    log.info('MCP default tools registered')
  }

  /**
   * 注册工具
   */
  public registerTool(tool: MCPTool): void {
    this.tools.set(tool.name, tool)
    log.info(`MCP tool registered: ${tool.name}`)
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
  public getToolDefinitions(): { name: string; description: string; parameters: any }[] {
    return this.getAvailableTools().map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }))
  }

  /**
   * 执行工具调用
   */
  public async executeTool(toolName: string, params: any): Promise<ToolCallResult> {
    const tool = this.tools.get(toolName)
    if (!tool) {
      return { success: false, error: `Tool not found: ${toolName}` }
    }

    try {
      log.info(`Executing MCP tool: ${toolName}`, params)
      const result = await tool.execute(params)
      
      // 记录调用历史
      this.recordToolCall(toolName, params, result)
      
      return result
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      log.error(`MCP tool execution failed: ${toolName}`, error)
      
      const result: ToolCallResult = { success: false, error: errorMessage }
      this.recordToolCall(toolName, params, result)
      
      return result
    }
  }

  /**
   * 执行知识库查询
   */
  private async executeKnowledgeBaseQuery(
    params: KnowledgeBaseQueryParams
  ): Promise<ToolCallResult> {
    try {
      const { query, projectId, topK = 5, searchType = 'hybrid' } = params

      if (typeof query !== 'string' || !query.trim()) {
        return { success: false, error: 'Missing required parameter: query (must be a non-empty string)' }
      }
      
      let results: any[] = []

      if (searchType === 'vector') {
        // 纯向量检索
        const embeddingService = EmbeddingService.getInstance()
        results = await embeddingService.search(projectId || '', query, topK)
      } else if (searchType === 'bm25') {
        // 纯BM25检索
        const bm25Service = BM25Service.getInstance()
        results = bm25Service.search(query, projectId, topK)
      } else {
        // 混合检索
        const embeddingService = EmbeddingService.getInstance()
        const bm25Service = BM25Service.getInstance()
        
        const vectorResults = await embeddingService.search(projectId || '', query, topK * 2)
        results = bm25Service.hybridSearch(
          query,
          vectorResults.map(r => ({ documentId: r.documentId, score: r.score })),
          projectId,
          topK
        )
      }

      // 应用过滤器
      if (params.filters?.documentIds && params.filters.documentIds.length > 0) {
        results = results.filter(r => params.filters!.documentIds!.includes(r.documentId))
      }

      const result: KnowledgeBaseQueryResult = {
        results: results.map(r => ({
          documentId: r.documentId,
          documentName: r.documentName,
          content: r.content,
          score: r.score,
          highlights: (r as any).highlights
        })),
        totalCount: results.length,
        searchType,
        query
      }

      return { success: true, data: result }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Knowledge base query failed' 
      }
    }
  }

  /**
   * 执行文档列表查询
   */
  private async executeListDocuments(
    params: { projectId: string; status?: string }
  ): Promise<ToolCallResult> {
    try {
      const db = DatabaseService.getInstance()
      
      let sql = 'SELECT id, name, status, created_at FROM documents WHERE project_id = ?'
      const queryParams: any[] = [params.projectId]
      
      if (params.status && params.status !== 'all') {
        sql += ' AND status = ?'
        queryParams.push(params.status)
      }
      
      sql += ' ORDER BY created_at DESC'
      
      const documents = db.prepare(sql).all(...queryParams) as {
        id: string
        name: string
        status: string
        created_at: string
      }[]

      return {
        success: true,
        data: {
          documents: documents.map(d => ({
            id: d.id,
            name: d.name,
            status: d.status,
            createdAt: d.created_at
          })),
          totalCount: documents.length
        }
      }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Failed to list documents' 
      }
    }
  }

  /**
   * 执行获取文档内容
   */
  private async executeGetDocumentContent(
    params: { documentId: string }
  ): Promise<ToolCallResult> {
    try {
      if (typeof params.documentId !== 'string' || !params.documentId.trim()) {
        return { success: false, error: 'Missing required parameter: documentId' }
      }

      const db = DatabaseService.getInstance()
      
      // 获取文档信息
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(params.documentId) as {
        id: string
        name: string
        markdown_path: string
        status: string
      } | undefined

      if (!doc) {
        return { success: false, error: 'Document not found' }
      }

      // 获取文档向量的内容
      const vectors = db.prepare(
        'SELECT content FROM document_vectors WHERE document_id = ? ORDER BY chunk_index'
      ).all(params.documentId) as { content: string }[]

      const fullContent = vectors.map(v => v.content).join('\n\n')

      return {
        success: true,
        data: {
          document: {
            id: doc.id,
            name: doc.name,
            status: doc.status,
            content: fullContent,
            chunkCount: vectors.length
          }
        }
      }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Failed to get document content' 
      }
    }
  }

  /**
   * 执行多轮查询
   */
  private async executeMultiStepQuery(
    params: { queries: string[]; projectId?: string; topK?: number }
  ): Promise<ToolCallResult> {
    try {
      const { queries, projectId, topK = 3 } = params
      const allResults: KnowledgeBaseQueryResult['results'] = []

      if (!Array.isArray(queries) || queries.length === 0) {
        return { success: false, error: 'Missing required parameter: queries (must be a non-empty array of strings)' }
      }
      
      for (const query of queries) {
        const result = await this.executeKnowledgeBaseQuery({
          query,
          projectId,
          topK,
          searchType: 'hybrid'
        })

        if (result.success && result.data) {
          const queryResults = (result.data as KnowledgeBaseQueryResult).results
          
          // 去重：只添加未出现过的文档
          for (const r of queryResults) {
            if (!allResults.find(existing => existing.documentId === r.documentId)) {
              allResults.push(r)
            }
          }
        }
      }

      return {
        success: true,
        data: {
          results: allResults,
          totalCount: allResults.length,
          queryCount: queries.length,
          queries
        }
      }
    } catch (error) {
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Multi-step query failed' 
      }
    }
  }

  /**
   * 记录工具调用历史
   */
  private recordToolCall(tool: string, params: any, result: ToolCallResult): void {
    this.toolCallHistory.push({
      tool,
      params,
      result,
      timestamp: new Date().toISOString()
    })

    // 限制历史记录大小
    if (this.toolCallHistory.length > this.maxHistorySize) {
      this.toolCallHistory = this.toolCallHistory.slice(-this.maxHistorySize)
    }
  }

  /**
   * 获取工具调用历史
   */
  public getToolCallHistory(limit: number = 10): typeof this.toolCallHistory {
    return this.toolCallHistory.slice(-limit)
  }

  /**
   * 清空工具调用历史
   */
  public clearToolCallHistory(): void {
    this.toolCallHistory = []
    log.info('MCP tool call history cleared')
  }

  /**
   * 构建工具调用的系统提示词
   */
  public buildToolSystemPrompt(): string {
    const tools = this.getToolDefinitions()
    
    let prompt = `你是一个具备自主思考和工具调用能力的智能助手。你可以主动使用工具来查询知识库，获取回答问题所需的信息。所有的决策权交由你掌控：你可以决定何时查询、查询什么关键词，以及何时得出最终结论。\n\n可用工具列表：\n`
    
    for (const tool of tools) {
      prompt += `\n- 工具名: \`${tool.name}\`\n  描述: ${tool.description}\n  参数 (JSON Schema): ${JSON.stringify(tool.parameters, null, 2)}\n`
    }

    prompt += `
使用工具的严格规则：
1. 若需使用工具，你必须且只能输出以下严格的 JSON 和 XML 格式（尽量不要在 <tool_call> 标签内外附加过多其他文字）：
<tool_call>
{
  "name": "tool_name",
  "parameters": {
    "param1": "value1"
  }
}
</tool_call>

2. 每次输出只能包含一个 <tool_call>。
3. 系统会拦截你的工具调用，执行完毕后，会将结果以 <tool_result> 的形式返回给你。
4. 获取到结果后，你可以基于结果直接回答用户问题，或者如果信息不足，再次发起 <tool_call>。
5. 当你认为已经获取足够信息，或者不需要查阅知识库时，直接输出最终的回答文本即可，不要出现 <tool_call>。`

    return prompt
  }
}

export { MCPToolService }
