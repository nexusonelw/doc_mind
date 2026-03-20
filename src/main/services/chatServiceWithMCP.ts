/**
 * Chat Service with MCP - 支持MCP工具调用的聊天服务
 * 增强版聊天服务，支持模型连续调用知识库查询工具
 */
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { EmbeddingService, SearchResult } from './embeddingService'
import { BM25Service } from './bm25Service'
import { LLMService } from './llmService'
import { SettingsService } from './settingsService'
import { DatabaseService, ChatMessage as DBChatMessage } from './databaseService'
import { MCPService, MCPToolCall, MCPToolResult } from './mcpService'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  timestamp: string
  toolCalls?: MCPToolCall[]
  toolResults?: MCPToolResult[]
  sources?: {
    documentId: string
    documentName: string
    content: string
    score: number
  }[]
}

export interface ChatOptions {
  useMCP?: boolean
  maxToolIterations?: number
  searchType?: 'vector' | 'bm25' | 'hybrid'
  topK?: number
}

class ChatServiceWithMCP {
  private static instance: ChatServiceWithMCP

  private constructor() {}

  public static getInstance(): ChatServiceWithMCP {
    if (!ChatServiceWithMCP.instance) {
      ChatServiceWithMCP.instance = new ChatServiceWithMCP()
    }
    return ChatServiceWithMCP.instance
  }

  /**
   * 发送消息并获取AI响应（支持MCP工具调用）
   */
  public async sendMessageWithMCP(
    projectId: string,
    message: string,
    options: ChatOptions = {}
  ): Promise<ChatMessage> {
    const {
      useMCP = true,
      maxToolIterations = 3,
      searchType = 'hybrid',
      topK = 5
    } = options

    const now = new Date().toISOString()

    // 保存用户消息
    const userMessage: ChatMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: now
    }
    this.saveMessageToDatabase(projectId, userMessage)

    try {
      const settings = SettingsService.getInstance().getSettings()
      const systemMessage = this.buildSystemPrompt(settings.systemPrompt, useMCP)

      let assistantMessage: ChatMessage

      if (useMCP) {
        // 使用MCP工具调用
        assistantMessage = await this.chatWithTools(projectId, message, systemMessage, {
          maxToolIterations,
          searchType,
          topK
        })
      } else {
        // 传统RAG方式
        assistantMessage = await this.chatWithRAG(projectId, message, systemMessage, {
          searchType,
          topK
        })
      }

      // 保存AI响应
      this.saveMessageToDatabase(projectId, assistantMessage)
      log.info(`Chat response generated for project: ${projectId}`)

      return assistantMessage
    } catch (error) {
      log.error('Failed to send message:', error)

      const errorMessage: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: `抱歉，处理您的请求时发生错误：${error instanceof Error ? error.message : '未知错误'}`,
        timestamp: new Date().toISOString()
      }

      this.saveMessageToDatabase(projectId, errorMessage)
      return errorMessage
    }
  }

  /**
   * 流式发送消息（支持MCP工具调用）
   */
  public async streamMessageWithMCP(
    projectId: string,
    message: string,
    onChunk: (chunk: string, isFirst: boolean) => void,
    options: ChatOptions = {}
  ): Promise<ChatMessage> {
    const {
      useMCP = true,
      maxToolIterations = 3,
      searchType = 'hybrid',
      topK = 5
    } = options

    const now = new Date().toISOString()

    // 保存用户消息
    const userMessage: ChatMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: now
    }
    this.saveMessageToDatabase(projectId, userMessage)

    try {
      const settings = SettingsService.getInstance().getSettings()
      const systemMessage = this.buildSystemPrompt(settings.systemPrompt, useMCP)

      let assistantMessage: ChatMessage

      if (useMCP) {
        assistantMessage = await this.streamWithTools(
          projectId,
          message,
          systemMessage,
          onChunk,
          { maxToolIterations, searchType, topK }
        )
      } else {
        assistantMessage = await this.streamWithRAG(
          projectId,
          message,
          systemMessage,
          onChunk,
          { searchType, topK }
        )
      }

      // 保存AI响应
      this.saveMessageToDatabase(projectId, assistantMessage)
      return assistantMessage
    } catch (error) {
      log.error('Failed to stream message:', error)

      const errorMessage: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: `抱歉，处理您的请求时发生错误：${error instanceof Error ? error.message : '未知错误'}`,
        timestamp: new Date().toISOString()
      }

      this.saveMessageToDatabase(projectId, errorMessage)
      return errorMessage
    }
  }

  /**
   * 使用MCP工具调用进行对话
   */
  private async chatWithTools(
    projectId: string,
    message: string,
    systemMessage: string,
    options: { maxToolIterations: number; searchType: string; topK: number }
  ): Promise<ChatMessage> {
    const mcpService = MCPService.getInstance()
    const llmService = LLMService.getInstance()
    const settings = SettingsService.getInstance().getSettings()

    // 创建MCP会话
    const session = mcpService.createSession(projectId, options.maxToolIterations)

    const messages: { role: string; content: string }[] = [
      { role: 'system', content: systemMessage },
      { role: 'user', content: message }
    ]

    let finalContent = ''
    let allToolCalls: MCPToolCall[] = []
    let allToolResults: MCPToolResult[] = []

    // 工具调用循环
    while (mcpService.canContinue(session.id)) {
      // 调用LLM
      const response = await llmService.chat(messages, {
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        tools: mcpService.getToolsForLLM()
      })

      // 检查是否有工具调用
      if (response.toolCalls && response.toolCalls.length > 0) {
        allToolCalls.push(...response.toolCalls)

        // 执行工具调用
        const toolResults = await mcpService.executeToolCalls(session.id, response.toolCalls)
        allToolResults.push(...toolResults)

        // 添加工具调用到消息历史
        messages.push({
          role: 'assistant',
          content: response.content || ''
        })

        // 添加工具结果到消息历史
        for (const result of toolResults) {
          messages.push({
            role: 'tool',
            content: result.content
          })
        }
      } else {
        // 没有工具调用，获取最终回复
        finalContent = response.content
        break
      }
    }

    // 清理会话
    mcpService.cleanupSession(session.id)

    // 提取来源信息
    const sources = this.extractSourcesFromToolResults(allToolResults)

    return {
      id: uuidv4(),
      role: 'assistant',
      content: finalContent,
      timestamp: new Date().toISOString(),
      toolCalls: allToolCalls,
      toolResults: allToolResults,
      sources
    }
  }

  /**
   * 使用MCP工具调用进行流式对话
   */
  private async streamWithTools(
    projectId: string,
    message: string,
    systemMessage: string,
    onChunk: (chunk: string, isFirst: boolean) => void,
    options: { maxToolIterations: number; searchType: string; topK: number }
  ): Promise<ChatMessage> {
    const mcpService = MCPService.getInstance()
    const llmService = LLMService.getInstance()
    const settings = SettingsService.getInstance().getSettings()

    // 创建MCP会话
    const session = mcpService.createSession(projectId, options.maxToolIterations)

    const messages: { role: string; content: string }[] = [
      { role: 'system', content: systemMessage },
      { role: 'user', content: message }
    ]

    let finalContent = ''
    let allToolCalls: MCPToolCall[] = []
    let allToolResults: MCPToolResult[] = []

    // 工具调用循环
    while (mcpService.canContinue(session.id)) {
      // 调用LLM（非流式，因为需要检查工具调用）
      const response = await llmService.chat(messages, {
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        tools: mcpService.getToolsForLLM()
      })

      // 检查是否有工具调用
      if (response.toolCalls && response.toolCalls.length > 0) {
        allToolCalls.push(...response.toolCalls)

        // 执行工具调用
        const toolResults = await mcpService.executeToolCalls(session.id, response.toolCalls)
        allToolResults.push(...toolResults)

        // 添加工具调用到消息历史
        messages.push({
          role: 'assistant',
          content: response.content || ''
        })

        // 添加工具结果到消息历史
        for (const result of toolResults) {
          messages.push({
            role: 'tool',
            content: result.content
          })
        }
      } else {
        // 没有工具调用，流式输出最终回复
        finalContent = response.content

        // 模拟流式输出
        let isFirst = true
        for (let i = 0; i < response.content.length; i += 10) {
          const chunk = response.content.substring(i, i + 10)
          onChunk(chunk, isFirst)
          isFirst = false
          await new Promise(resolve => setTimeout(resolve, 10))
        }

        break
      }
    }

    // 清理会话
    mcpService.cleanupSession(session.id)

    // 提取来源信息
    const sources = this.extractSourcesFromToolResults(allToolResults)

    return {
      id: uuidv4(),
      role: 'assistant',
      content: finalContent,
      timestamp: new Date().toISOString(),
      toolCalls: allToolCalls,
      toolResults: allToolResults,
      sources
    }
  }

  /**
   * 使用传统RAG方式进行对话
   */
  private async chatWithRAG(
    projectId: string,
    message: string,
    systemMessage: string,
    options: { searchType: string; topK: number }
  ): Promise<ChatMessage> {
    const llmService = LLMService.getInstance()
    const settings = SettingsService.getInstance().getSettings()

    // 检索相关文档
    let searchResults: SearchResult[] = []

    if (options.searchType === 'vector') {
      searchResults = await EmbeddingService.getInstance().search(
        projectId,
        message,
        options.topK
      )
    } else if (options.searchType === 'bm25') {
      const bm25Results = BM25Service.getInstance().search(message, projectId, options.topK)
      searchResults = bm25Results.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    } else {
      // hybrid
      const vectorResults = await EmbeddingService.getInstance().search(
        projectId,
        message,
        options.topK * 2
      )
      const hybridResults = BM25Service.getInstance().hybridSearch(
        message,
        vectorResults.map(r => ({ documentId: r.documentId, score: r.score })),
        projectId,
        options.topK
      )
      searchResults = hybridResults.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    }

    // 构建prompt
    const prompt = this.buildRAGPrompt(message, searchResults)

    // 调用大模型
    const response = await llmService.chat(
      [
        { role: 'system', content: systemMessage },
        { role: 'user', content: prompt }
      ],
      {
        temperature: settings.temperature,
        maxTokens: settings.maxTokens
      }
    )

    return {
      id: uuidv4(),
      role: 'assistant',
      content: response.content,
      timestamp: new Date().toISOString(),
      sources: searchResults.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    }
  }

  /**
   * 使用传统RAG方式进行流式对话
   */
  private async streamWithRAG(
    projectId: string,
    message: string,
    systemMessage: string,
    onChunk: (chunk: string, isFirst: boolean) => void,
    options: { searchType: string; topK: number }
  ): Promise<ChatMessage> {
    const llmService = LLMService.getInstance()
    const settings = SettingsService.getInstance().getSettings()

    // 检索相关文档
    let searchResults: SearchResult[] = []

    if (options.searchType === 'vector') {
      searchResults = await EmbeddingService.getInstance().search(
        projectId,
        message,
        options.topK
      )
    } else if (options.searchType === 'bm25') {
      const bm25Results = BM25Service.getInstance().search(message, projectId, options.topK)
      searchResults = bm25Results.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    } else {
      // hybrid
      const vectorResults = await EmbeddingService.getInstance().search(
        projectId,
        message,
        options.topK * 2
      )
      const hybridResults = BM25Service.getInstance().hybridSearch(
        message,
        vectorResults.map(r => ({ documentId: r.documentId, score: r.score })),
        projectId,
        options.topK
      )
      searchResults = hybridResults.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    }

    // 构建prompt
    const prompt = this.buildRAGPrompt(message, searchResults)

    // 流式调用大模型
    let fullContent = ''
    let isFirst = true

    await llmService.chat(
      [
        { role: 'system', content: systemMessage },
        { role: 'user', content: prompt }
      ],
      {
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        stream: true,
        onChunk: (chunk) => {
          fullContent += chunk
          onChunk(chunk, isFirst)
          isFirst = false
        }
      }
    )

    return {
      id: uuidv4(),
      role: 'assistant',
      content: fullContent,
      timestamp: new Date().toISOString(),
      sources: searchResults.map(r => ({
        documentId: r.documentId,
        documentName: r.documentName,
        content: r.content,
        score: r.score
      }))
    }
  }

  /**
   * 构建系统提示词
   */
  private buildSystemPrompt(basePrompt: string, useMCP: boolean): string {
    if (useMCP) {
      return `${basePrompt}

你可以使用以下工具来帮助回答用户的问题：
1. queryKnowledgeBase - 查询知识库中的文档内容
2. getDocumentDetail - 获取指定文档的详细内容
3. listProjectDocuments - 列出项目中的所有文档
4. searchDocuments - 搜索文档标题和文件名

当用户询问关于文档内容的问题时，请使用 queryKnowledgeBase 工具进行检索。
如果需要查看特定文档的完整内容，请使用 getDocumentDetail 工具。

请根据检索到的信息回答用户的问题。如果检索结果不足以回答问题，请明确告知用户。`
    }

    return basePrompt
  }

  /**
   * 构建RAG prompt
   */
  private buildRAGPrompt(query: string, results: SearchResult[]): string {
    if (results.length === 0) {
      return query
    }

    const context = results
      .map(
        (r, i) =>
          `[文档${i + 1}] ${r.documentName}\n${r.content.substring(0, 500)}${
            r.content.length > 500 ? '...' : ''
          }`
      )
      .join('\n\n')

    return `基于以下文档内容回答问题：

${context}

问题：${query}

请根据提供的文档内容回答。如果文档中没有相关信息，请明确告知。`
  }

  /**
   * 从工具结果中提取来源信息
   */
  private extractSourcesFromToolResults(toolResults: MCPToolResult[]): any[] {
    const sources: any[] = []
    const seenDocs = new Set<string>()

    for (const result of toolResults) {
      if (result.name === 'queryKnowledgeBase' && result.success) {
        // 解析查询结果
        const lines = result.content.split('\n')
        for (const line of lines) {
          const match = line.match(/^\[(\d+)\]\s+(.+?)\s+\(/)
          if (match) {
            const docName = match[2]
            if (!seenDocs.has(docName)) {
              seenDocs.add(docName)
              sources.push({
                documentName: docName,
                content: line
              })
            }
          }
        }
      }
    }

    return sources
  }

  /**
   * 保存消息到数据库
   */
  private saveMessageToDatabase(projectId: string, message: ChatMessage): void {
    try {
      const role: DBChatMessage['role'] = message.role === 'tool' ? 'assistant' : message.role
      DatabaseService.getInstance().createChatMessage({
        id: message.id,
        project_id: projectId,
        role,
        content: message.content,
        created_at: message.timestamp,
        tool_calls: message.toolCalls ? JSON.stringify(message.toolCalls) : undefined
      })
    } catch (error) {
      log.error('Failed to save message to database:', error)
    }
  }

  /**
   * 获取聊天历史
   */
  public getHistory(projectId: string): ChatMessage[] {
    try {
      const dbMessages = DatabaseService.getInstance().getChatMessages(projectId)

      return dbMessages.map(msg => ({
        id: msg.id,
        role: msg.role as 'user' | 'assistant' | 'system' | 'tool',
        content: msg.content,
        timestamp: msg.created_at,
        toolCalls: this.parseToolCalls(msg.tool_calls)
      }))
    } catch (error) {
      log.error('Failed to get chat history:', error)
      return []
    }
  }

  /**
   * 删除单条聊天记录
   */
  public deleteMessage(messageId: string): boolean {
    try {
      DatabaseService.getInstance().deleteChatMessage(messageId)
      log.info(`Deleted message: ${messageId}`)
      return true
    } catch (error) {
      log.error('Failed to delete message:', error)
      return false
    }
  }

  /**
   * 清空项目聊天记录
   */
  public clearHistory(projectId: string): boolean {
    try {
      DatabaseService.getInstance().clearChatMessages(projectId)
      log.info(`Cleared chat history for project: ${projectId}`)
      return true
    } catch (error) {
      log.error('Failed to clear chat history:', error)
      return false
    }
  }

  private parseToolCalls(raw: string | undefined): MCPToolCall[] | undefined {
    if (!raw) return undefined
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
}

export { ChatServiceWithMCP }
