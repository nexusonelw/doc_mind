/**
 * Tool Service - MCP工具调用服务
 * 支持知识库查询等工具，实现连续工具调用
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { DatabaseService } from './databaseService'
import { EmbeddingService } from './embeddingService'

// 工具定义接口
export interface ToolDefinition {
  name: string
  description: string
  parameters: {
    type: string
    properties: Record<string, {
      type: string
      description: string
      enum?: string[]
    }>
    required: string[]
  }
}

// 工具调用请求
export interface ToolCallRequest {
  id: string
  name: string
  arguments: Record<string, unknown>
}

// 工具调用结果
export interface ToolCallResult {
  id: string
  name: string
  success: boolean
  data?: unknown
  error?: string
}

// 知识库查询参数
interface KnowledgeBaseQueryParams {
  query: string
  projectId: string
  topK?: number
  searchType?: 'vector' | 'bm25' | 'hybrid'
}

// 文档查询参数
interface DocumentQueryParams {
  projectId: string
  documentId?: string
  status?: 'pending' | 'processing' | 'completed' | 'failed'
}

class ToolService {
  private static instance: ToolService
  private tools: Map<string, ToolDefinition> = new Map()
  private toolHandlers: Map<string, (args: Record<string, unknown>) => Promise<unknown>> = new Map()

  private constructor() {
    this.registerDefaultTools()
  }

  public static getInstance(): ToolService {
    if (!ToolService.instance) {
      ToolService.instance = new ToolService()
    }
    return ToolService.instance
  }

  /**
   * 注册默认工具
   */
  private registerDefaultTools(): void {
    // 1. 知识库查询工具
    this.registerTool({
      name: 'knowledge_base_search',
      description: '搜索知识库中的文档内容，支持向量检索、BM25全文检索和混合检索。用于回答用户关于文档内容的问题。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '搜索查询语句'
          },
          projectId: {
            type: 'string',
            description: '项目ID，指定要搜索的项目'
          },
          topK: {
            type: 'number',
            description: '返回的最相关结果数量，默认5条'
          },
          searchType: {
            type: 'string',
            description: '搜索类型：vector（向量检索）、bm25（全文检索）、hybrid（混合检索）',
            enum: ['vector', 'bm25', 'hybrid']
          }
        },
        required: ['query', 'projectId']
      }
    }, this.handleKnowledgeBaseSearch.bind(this))

    // 2. 文档列表查询工具
    this.registerTool({
      name: 'list_documents',
      description: '获取项目中的文档列表，可以按状态筛选。',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: '项目ID'
          },
          status: {
            type: 'string',
            description: '文档状态筛选：pending（待处理）、processing（处理中）、completed（已完成）、failed（失败）',
            enum: ['pending', 'processing', 'completed', 'failed']
          }
        },
        required: ['projectId']
      }
    }, this.handleListDocuments.bind(this))

    // 3. 获取文档内容工具
    this.registerTool({
      name: 'get_document_content',
      description: '获取指定文档的完整内容（Markdown格式）。',
      parameters: {
        type: 'object',
        properties: {
          projectId: {
            type: 'string',
            description: '项目ID'
          },
          documentId: {
            type: 'string',
            description: '文档ID'
          }
        },
        required: ['projectId', 'documentId']
      }
    }, this.handleGetDocumentContent.bind(this))

    // 4. 多轮查询工具（支持连续查询）
    this.registerTool({
      name: 'multi_step_search',
      description: '执行多步骤搜索，先进行宽泛搜索，然后根据初步结果进行精细化查询。适用于复杂问题。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '主要查询语句'
          },
          projectId: {
            type: 'string',
            description: '项目ID'
          },
          subQueries: {
            type: 'array',
            description: '子查询列表，用于细化搜索',
            items: {
              type: 'string'
            }
          },
          topK: {
            type: 'number',
            description: '每个查询返回的结果数量，默认3条'
          }
        },
        required: ['query', 'projectId']
      }
    }, this.handleMultiStepSearch.bind(this))

    log.info('Default tools registered:', Array.from(this.tools.keys()))
  }

  /**
   * 注册工具
   */
  public registerTool(
    definition: ToolDefinition,
    handler: (args: Record<string, unknown>) => Promise<unknown>
  ): void {
    this.tools.set(definition.name, definition)
    this.toolHandlers.set(definition.name, handler)
    log.info(`Tool registered: ${definition.name}`)
  }

  /**
   * 获取所有工具定义
   */
  public getToolDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values())
  }

  /**
   * 获取工具定义（用于LLM function calling）
   */
  public getToolDefinitionsForLLM(): Array<{
    type: string
    function: {
      name: string
      description: string
      parameters: ToolDefinition['parameters']
    }
  }> {
    return Array.from(this.tools.values()).map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }))
  }

  /**
   * 执行单个工具调用
   */
  public async executeTool(call: ToolCallRequest): Promise<ToolCallResult> {
    const handler = this.toolHandlers.get(call.name)
    
    if (!handler) {
      return {
        id: call.id,
        name: call.name,
        success: false,
        error: `Tool not found: ${call.name}`
      }
    }

    try {
      log.info(`Executing tool: ${call.name}`, call.arguments)
      const data = await handler(call.arguments)
      
      return {
        id: call.id,
        name: call.name,
        success: true,
        data
      }
    } catch (error) {
      log.error(`Tool execution failed: ${call.name}`, error)
      
      return {
        id: call.id,
        name: call.name,
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  /**
   * 执行多个工具调用（支持连续调用）
   */
  public async executeTools(calls: ToolCallRequest[]): Promise<ToolCallResult[]> {
    const results: ToolCallResult[] = []
    
    for (const call of calls) {
      const result = await this.executeTool(call)
      results.push(result)
      
      // 如果工具调用失败，可以选择是否继续执行后续工具
      // 这里选择继续执行，让LLM决定如何处理错误
    }
    
    return results
  }

  /**
   * 处理知识库搜索
   */
  private async handleKnowledgeBaseSearch(args: Record<string, unknown>): Promise<unknown> {
    const params = args as KnowledgeBaseQueryParams
    const { query, projectId, topK = 5, searchType = 'hybrid' } = params

    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('Missing required parameter: query')
    }

    log.info(`Knowledge base search: "${query}" in project ${projectId}, type: ${searchType}`)

    let results: Array<{
      document_id: string
      chunk_index: number
      content: string
      score: number
    }> = []

    switch (searchType) {
      case 'vector': {
        // 向量检索
        const embeddingService = EmbeddingService.getInstance()
        const vectorResults = await embeddingService.search(projectId, query, topK)
        results = vectorResults.map(r => ({
          document_id: r.documentId,
          chunk_index: 0,
          content: r.content,
          score: r.score
        }))
        break
      }
      
      case 'bm25': {
        // BM25全文检索
        const bm25Results = DatabaseService.getInstance().searchBM25(query, projectId, topK)
        results = bm25Results.map(r => ({
          document_id: r.document_id,
          chunk_index: r.chunk_index,
          content: r.content,
          score: r.rank
        }))
        break
      }
      
      case 'hybrid':
      default: {
        // 混合检索
        const embeddingService = EmbeddingService.getInstance()
        const queryVector = await embeddingService.generateEmbedding(query)
        
        const hybridResults = DatabaseService.getInstance().searchHybrid(query, queryVector, projectId, topK)
        results = hybridResults.map(r => ({
          document_id: r.document_id,
          chunk_index: r.chunk_index,
          content: r.content,
          score: r.combined_score
        }))
        break
      }
    }

    // 获取文档名称
    const enrichedResults = await Promise.all(
      results.map(async (r) => {
        const doc = DatabaseService.getInstance().getDocument(r.document_id)
        return {
          ...r,
          document_name: doc?.name || 'Unknown'
        }
      })
    )

    return {
      query,
      searchType,
      resultCount: enrichedResults.length,
      results: enrichedResults
    }
  }

  /**
   * 处理文档列表查询
   */
  private async handleListDocuments(args: Record<string, unknown>): Promise<unknown> {
    const params = args as DocumentQueryParams
    const { projectId, status } = params

    const documents = DatabaseService.getInstance().getDocumentsByProject(projectId)
    
    let filteredDocs = documents
    if (status) {
      filteredDocs = documents.filter(d => d.status === status)
    }

    return {
      projectId,
      totalCount: documents.length,
      filteredCount: filteredDocs.length,
      documents: filteredDocs.map(d => ({
        id: d.id,
        name: d.name,
        status: d.status,
        created_at: d.created_at,
        updated_at: d.updated_at
      }))
    }
  }

  /**
   * 处理获取文档内容
   */
  private async handleGetDocumentContent(args: Record<string, unknown>): Promise<unknown> {
    const { projectId, documentId } = args as { projectId: string; documentId: string }

    if (typeof documentId !== 'string' || !documentId.trim()) {
      throw new Error('Missing required parameter: documentId')
    }

    const doc = DatabaseService.getInstance().getDocument(documentId)
    if (!doc || doc.project_id !== projectId) {
      throw new Error(`Document not found: ${documentId}`)
    }

    // 读取Markdown内容
    const fs = require('fs')
    let content = ''
    if (fs.existsSync(doc.markdown_path)) {
      content = fs.readFileSync(doc.markdown_path, 'utf-8')
    }

    return {
      documentId,
      documentName: doc.name,
      status: doc.status,
      content,
      contentLength: content.length
    }
  }

  /**
   * 处理多步骤搜索
   */
  private async handleMultiStepSearch(args: Record<string, unknown>): Promise<unknown> {
    const { query, projectId, subQueries = [], topK = 3 } = args as {
      query: string
      projectId: string
      subQueries?: string[]
      topK?: number
    }

    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('Missing required parameter: query')
    }

    const allQueries = [query, ...subQueries]
    const allResults: Array<{
      query: string
      results: unknown[]
    }> = []

    // 执行所有查询
    for (const q of allQueries) {
      const result = await this.handleKnowledgeBaseSearch({
        query: q,
        projectId,
        topK,
        searchType: 'hybrid'
      })
      
      allResults.push({
        query: q,
        results: (result as { results: unknown[] }).results
      })
    }

    // 合并并去重结果
    const seenChunks = new Set<string>()
    const mergedResults: unknown[] = []

    for (const { query: q, results } of allResults) {
      for (const r of results) {
        const key = `${(r as { document_id: string }).document_id}_${(r as { chunk_index: number }).chunk_index}`
        if (!seenChunks.has(key)) {
          seenChunks.add(key)
          mergedResults.push({
            ...r,
            matchedQuery: q
          })
        }
      }
    }

    // 按分数排序
    mergedResults.sort((a, b) => (b as { score: number }).score - (a as { score: number }).score)

    return {
      mainQuery: query,
      subQueries,
      totalQueries: allQueries.length,
      uniqueResults: mergedResults.length,
      results: mergedResults.slice(0, topK * 2) // 返回更多结果供LLM选择
    }
  }

  /**
   * 构建系统提示词（包含可用工具信息）
   */
  public buildSystemPromptWithTools(basePrompt: string): string {
    const toolDescriptions = this.getToolDefinitions().map(tool => {
      const params = Object.entries(tool.parameters.properties)
        .map(([name, prop]) => {
          const required = tool.parameters.required.includes(name) ? ' (required)' : ' (optional)'
          return `    - ${name}: ${prop.description}${required}`
        })
        .join('\n')

      return `
## ${tool.name}
${tool.description}

Parameters:
${params}
`
    }).join('\n')

    return `${basePrompt}

You have access to the following tools to help answer user questions:

${toolDescriptions}

When you need to use a tool, respond with a JSON object in the following format:
{
  "tool_calls": [
    {
      "id": "call_1",
      "name": "tool_name",
      "arguments": { "param1": "value1", "param2": "value2" }
    }
  ]
}

The system will execute the tools and return the results to you. You can then use those results to answer the user's question.`
  }
}

export { ToolService }
