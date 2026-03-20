/**
 * Chat Service - 聊天服务
 * 支持流式输出和数据库保存
 */
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { LLMService } from './llmService'
import { SettingsService } from './settingsService'
import { DatabaseService, ChatMessage as DBChatMessage } from './databaseService'
import { MCPToolService } from './mcpToolService'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: string
  toolCalls?: {
    name: string
    parameters: any
    result: any
  }[]
}

class ChatService {
  private static instance: ChatService

  private constructor() {}

  public static getInstance(): ChatService {
    if (!ChatService.instance) {
      ChatService.instance = new ChatService()
    }
    return ChatService.instance
  }

  /**
   * 初始化服务
   */
  public initialize(): void {
    log.info('Chat service initialized')
  }

  /**
   * 获取聊天历史（从数据库）
   */
  public getHistory(projectId: string): ChatMessage[] {
    try {
      const dbMessages = DatabaseService.getInstance().getChatMessages(projectId)

      return dbMessages.map(msg => ({
        id: msg.id,
        role: msg.role,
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
   * 发送消息（非流式）- 完全由 AI 决定何时查库
   */
  public async sendMessage(projectId: string, message: string): Promise<ChatMessage> {
    const now = new Date().toISOString()

    const userMessage: ChatMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: now
    }
    this.saveMessageToDatabase(projectId, userMessage)

    try {
      const settings = SettingsService.getInstance().getSettings()
      const mcpService = MCPToolService.getInstance()
      const toolPrompt = mcpService.buildToolSystemPrompt()
      const systemMessage = (settings.systemPrompt || '你是一个专业的文档问答助手。') + '\n\n' + toolPrompt

      const messages: any[] = [
        { role: 'system', content: systemMessage },
        { role: 'user', content: message }
      ]

      const maxToolCalls = 3
      let toolCallCount = 0
      let finalContent = ''
      const toolCallsRecord: NonNullable<ChatMessage['toolCalls']> = []

      while (true) {
        const llmResponse = await LLMService.getInstance().chat(messages, {
          temperature: settings.temperature,
          maxTokens: settings.maxTokens
        })

        const fullContent = llmResponse.content || ''
        const parsedCall = this.extractToolCall(fullContent)

        if (!parsedCall) {
          finalContent = fullContent.trim()
          break
        }

        if (toolCallCount >= maxToolCalls) {
          finalContent = this.stripToolCallBlocks(fullContent) || '抱歉，达到工具调用上限，请尝试细化问题后重试。'
          break
        }

        toolCallCount++
        const toolParams = { ...(parsedCall.parameters || {}), projectId }

        log.info(`Executing tool: ${parsedCall.name}`, toolParams)

        let toolResult: any
        try {
          toolResult = await mcpService.executeTool(parsedCall.name, toolParams)
        } catch (error) {
          toolResult = { error: error instanceof Error ? error.message : 'Unknown error' }
        }

        toolCallsRecord.push({ name: parsedCall.name, parameters: toolParams, result: toolResult })

        messages.push({ role: 'assistant', content: fullContent })
        messages.push({
          role: 'user',
          content: `<tool_result>\n${JSON.stringify(toolResult)}\n</tool_result>\n请根据工具返回的结果继续回答。如果结果已足够，请直接输出最终答案；如果信息仍不足，可继续使用 <tool_call>。`
        })
      }

      const assistantMessage: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: finalContent,
        timestamp: new Date().toISOString(),
        toolCalls: toolCallsRecord.length > 0 ? toolCallsRecord : undefined
      }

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
   * 流式发送消息 - 完全由 AI 决定何时查库
   */
  public async streamMessage(
    projectId: string,
    message: string,
    onChunk: (chunk: string, isFirst: boolean) => void
  ): Promise<ChatMessage> {
    const now = new Date().toISOString()

    const userMessage: ChatMessage = {
      id: uuidv4(),
      role: 'user',
      content: message,
      timestamp: now
    }
    this.saveMessageToDatabase(projectId, userMessage)

    try {
      const settings = SettingsService.getInstance().getSettings()
      const mcpService = MCPToolService.getInstance()
      const toolPrompt = mcpService.buildToolSystemPrompt()
      const systemMessage = (settings.systemPrompt || '你是一个专业的文档问答助手。') + '\n\n' + toolPrompt

      const messages: any[] = [
        { role: 'system', content: systemMessage },
        { role: 'user', content: message }
      ]

      const maxToolCalls = 3
      let toolCallCount = 0
      let finalContent = ''
      let firstChunk = true
      const toolCallsRecord: NonNullable<ChatMessage['toolCalls']> = []

      while (true) {
        const llmResponse = await LLMService.getInstance().chat(messages, {
          temperature: settings.temperature,
          maxTokens: settings.maxTokens
        })

        const fullContent = llmResponse.content || ''
        const parsedCall = this.extractToolCall(fullContent)

        if (!parsedCall) {
          finalContent = fullContent.trim()
          break
        }

        if (toolCallCount >= maxToolCalls) {
          finalContent = this.stripToolCallBlocks(fullContent) || '抱歉，达到工具调用上限，请尝试细化问题后重试。'
          break
        }

        toolCallCount++
        const progressMsg = `\n> 正在调用工具: \`${parsedCall.name}\` ...\n`
        onChunk(progressMsg, firstChunk)
        firstChunk = false

        const toolParams = { ...(parsedCall.parameters || {}), projectId }

        log.info(`Executing tool from stream: ${parsedCall.name}`, toolParams)

        let toolResult: any
        try {
          toolResult = await mcpService.executeTool(parsedCall.name, toolParams)
        } catch (error) {
          toolResult = { error: error instanceof Error ? error.message : 'Unknown error' }
        }

        toolCallsRecord.push({ name: parsedCall.name, parameters: toolParams, result: toolResult })

        messages.push({ role: 'assistant', content: fullContent })
        messages.push({
          role: 'user',
          content: `<tool_result>\n${JSON.stringify(toolResult)}\n</tool_result>\n请根据工具返回的结果继续回答。如果结果已足够，请直接输出最终答案；如果信息仍不足，可继续使用 <tool_call>。`
        })
      }

      if (finalContent) {
        onChunk(finalContent, firstChunk)
      }

      const assistantMessage: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: finalContent,
        timestamp: new Date().toISOString(),
        toolCalls: toolCallsRecord.length > 0 ? toolCallsRecord : undefined
      }

      this.saveMessageToDatabase(projectId, assistantMessage)
      log.info(`Stream chat response generated for project: ${projectId}`)
      return assistantMessage
    } catch (error) {
      log.error('Failed to stream message:', error)
      const errorContent = `\n抱歉，处理您的请求时发生错误：${error instanceof Error ? error.message : '未知错误'}`
      onChunk(errorContent, true)

      const errorMessage: ChatMessage = {
        id: uuidv4(),
        role: 'assistant',
        content: errorContent,
        timestamp: new Date().toISOString()
      }

      this.saveMessageToDatabase(projectId, errorMessage)
      return errorMessage
    }
  }

  /**
   * 保存消息到数据库
   */
  private saveMessageToDatabase(projectId: string, message: ChatMessage): void {
    try {
      const dbMessage: DBChatMessage = {
        id: message.id,
        project_id: projectId,
        role: message.role,
        content: message.content,
        created_at: message.timestamp,
        tool_calls: message.toolCalls ? JSON.stringify(message.toolCalls) : undefined
      }
      DatabaseService.getInstance().createChatMessage(dbMessage)
    } catch (error) {
      log.error('Failed to save message to database:', error)
    }
  }

  private extractToolCall(content: string): { name: string; parameters: Record<string, any> } | null {
    const toolCallMatch = content.match(/<tool_call>([\s\S]*?)<\/tool_call>/i)
    if (!toolCallMatch) return null

    const raw = toolCallMatch[1].trim()
    const normalized = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim()

    try {
      const parsed = JSON.parse(normalized)
      if (parsed?.name && typeof parsed.name === 'string') {
        return {
          name: parsed.name,
          parameters: parsed.parameters && typeof parsed.parameters === 'object' ? parsed.parameters : {}
        }
      }
    } catch {
      // 兼容模型返回半结构化文本
    }

    const nameMatch = normalized.match(/"name"\s*:\s*"([^"]+)"/)
    if (!nameMatch) return null

    return {
      name: nameMatch[1],
      parameters: {}
    }
  }

  private stripToolCallBlocks(content: string): string {
    return content.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '').trim()
  }

  private parseToolCalls(raw: string | undefined): ChatMessage['toolCalls'] | undefined {
    if (!raw) return undefined
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 清空聊天历史
   */
  public clearHistory(projectId: string): void {
    try {
      DatabaseService.getInstance().clearChatMessages(projectId)
      log.info(`Chat history cleared for project: ${projectId}`)
    } catch (error) {
      log.error('Failed to clear chat history:', error)
    }
  }
}

export { ChatService }
