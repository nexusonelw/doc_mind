/**
 * LLM Service - 大语言模型服务
 * 支持多服务商：OpenAI、Anthropic、智谱AI、Ollama等
 * 支持流式输出
 */
import { SettingsService } from './settingsService'
import log from 'electron-log/main'

export interface LLMResponse {
  content: string
  usage?: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface StreamOptions {
  onChunk?: (chunk: string) => void
}

class LLMService {
  private static instance: LLMService

  private constructor() {}

  public static getInstance(): LLMService {
    if (!LLMService.instance) {
      LLMService.instance = new LLMService()
    }
    return LLMService.instance
  }

  /**
   * 发送聊天消息并获取响应
   */
  public async chat(
    messages: ChatMessage[], 
    options?: {
      model?: string
      temperature?: number
      maxTokens?: number
      stream?: boolean
      onChunk?: (chunk: string) => void
    }
  ): Promise<LLMResponse> {
    const settings = SettingsService.getInstance().getSettings()
    
    const model = options?.model || settings.model
    const temperature = options?.temperature ?? settings.temperature
    const maxTokens = options?.maxTokens ?? settings.maxTokens
    
    log.info(`Sending chat request to ${settings.provider} with model ${model}`)
    
    try {
      // 根据不同的服务商选择不同的调用方式
      switch (settings.provider) {
        case 'openai':
          return await this.callOpenAI(messages, model, temperature, maxTokens, options)
        case 'anthropic':
          return await this.callAnthropic(messages, model, temperature, maxTokens, options)
        case 'zhipu':
          return await this.callZhipu(messages, model, temperature, maxTokens, options)
        case 'ollama':
          return await this.callOllama(messages, model, temperature, maxTokens, options)
        default:
          return await this.callOpenAICompatible(messages, settings, model, temperature, maxTokens, options)
      }
    } catch (error) {
      log.error('LLM chat error:', error)
      throw error
    }
  }

  /**
   * 调用OpenAI API
   */
  private async callOpenAI(
    messages: ChatMessage[],
    model: string,
    temperature: number,
    maxTokens: number,
    options?: { stream?: boolean; onChunk?: (chunk: string) => void }
  ): Promise<LLMResponse> {
    const settings = SettingsService.getInstance().getSettings()
    const { OpenAI } = await import('openai')
    
    const client = new OpenAI({
      apiKey: settings.apiKey,
      baseURL: settings.apiUrl
    })

    if (options?.stream && options.onChunk) {
      const stream = await client.chat.completions.create({
        model,
        messages: messages as any,
        temperature,
        max_tokens: maxTokens,
        stream: true
      })

      let fullContent = ''
      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content || ''
        if (content) {
          fullContent += content
          options.onChunk(content)
        }
      }
      
      return { content: fullContent }
    } else {
      const response = await client.chat.completions.create({
        model,
        messages: messages as any,
        temperature,
        max_tokens: maxTokens
      })

      return {
        content: response.choices[0]?.message?.content || '',
        usage: response.usage ? {
          promptTokens: response.usage.prompt_tokens || 0,
          completionTokens: response.usage.completion_tokens || 0,
          totalTokens: response.usage.total_tokens || 0
        } : undefined
      }
    }
  }

  /**
   * 调用Anthropic API
   */
  private async callAnthropic(
    messages: ChatMessage[],
    model: string,
    temperature: number,
    maxTokens: number,
    options?: { stream?: boolean; onChunk?: (chunk: string) => void }
  ): Promise<LLMResponse> {
    const settings = SettingsService.getInstance().getSettings()
    const { Anthropic } = await import('@anthropic-ai/sdk')
    
    const client = new Anthropic({
      apiKey: settings.apiKey,
      baseURL: settings.apiUrl
    })

    // 转换消息格式
    const systemMessage = messages.find(m => m.role === 'system')
    const filteredMessages = messages.filter(m => m.role !== 'system')

    // Anthropic支持流式
    if (options?.stream && options.onChunk) {
      const stream = await client.messages.stream({
        model,
        max_tokens: maxTokens,
        temperature,
        system: systemMessage?.content,
        messages: filteredMessages as any
      })

      let fullContent = ''
      
      for await (const chunk of stream) {
        if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
          const text = chunk.delta.text
          fullContent += text
          options.onChunk(text)
        }
      }
      
      return { content: fullContent }
    } else {
      const response = await client.messages.create({
        model,
        max_tokens: maxTokens,
        temperature,
        system: systemMessage?.content,
        messages: filteredMessages as any
      })

      return {
        content: response.content[0]?.type === 'text' ? response.content[0].text : '',
        usage: response.usage ? {
          promptTokens: response.usage.input_tokens || 0,
          completionTokens: response.usage.output_tokens || 0,
          totalTokens: (response.usage.input_tokens || 0) + (response.usage.output_tokens || 0)
        } : undefined
      }
    }
  }

  /**
   * 调用智谱AI API
   */
  private async callZhipu(
    messages: ChatMessage[],
    model: string,
    temperature: number,
    maxTokens: number,
    options?: { stream?: boolean; onChunk?: (chunk: string) => void }
  ): Promise<LLMResponse> {
    const settings = SettingsService.getInstance().getSettings()
    
    // 转换消息格式
    const formattedMessages = messages.map(m => ({
      role: m.role === 'system' ? 'system' : m.role,
      content: m.content
    }))

    // 智谱AI支持流式
    if (options?.stream && options.onChunk) {
      const response = await fetch(`${settings.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: formattedMessages,
          temperature,
          max_tokens: maxTokens,
          stream: true
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Zhipu API error: ${error}`)
      }

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let fullContent = ''

      if (!reader) {
        throw new Error('Response body is null')
      }

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n').filter(line => line.trim() !== '')

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6)
              if (data === '[DONE]') continue
              
              try {
                const parsed = JSON.parse(data)
                const content = parsed.choices?.[0]?.delta?.content || ''
                if (content) {
                  fullContent += content
                  options.onChunk(content)
                }
              } catch (e) {
                // 忽略解析错误
              }
            }
          }
        }
      } finally {
        reader.releaseLock()
      }

      return { content: fullContent }
    } else {
      const response = await fetch(`${settings.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: formattedMessages,
          temperature,
          max_tokens: maxTokens
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Zhipu API error: ${error}`)
      }

      const data = await response.json()
      
      return {
        content: data.choices[0]?.message?.content || '',
        usage: data.usage ? {
          promptTokens: data.usage.prompt_tokens || 0,
          completionTokens: data.usage.completion_tokens || 0,
          totalTokens: data.usage.total_tokens || 0
        } : undefined
      }
    }
  }

  /**
   * 调用Ollama API
   */
  private async callOllama(
    messages: ChatMessage[],
    model: string,
    temperature: number,
    maxTokens: number,
    options?: { stream?: boolean; onChunk?: (chunk: string) => void }
  ): Promise<LLMResponse> {
    const settings = SettingsService.getInstance().getSettings()
    
    // Ollama支持流式
    if (options?.stream && options.onChunk) {
      const response = await fetch(`${settings.apiUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          stream: true
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Ollama API error: ${error}`)
      }

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let fullContent = ''

      if (!reader) {
        throw new Error('Response body is null')
      }

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n').filter(line => line.trim() !== '')

          for (const line of lines) {
            try {
              const parsed = JSON.parse(line)
              const content = parsed.message?.content || ''
              if (content) {
                fullContent += content
                options.onChunk(content)
              }
              if (parsed.done) break
            } catch (e) {
              // 忽略解析错误
            }
          }
        }
      } finally {
        reader.releaseLock()
      }

      return { content: fullContent }
    } else {
      const response = await fetch(`${settings.apiUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          stream: false
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Ollama API error: ${error}`)
      }

      const data = await response.json()
      
      return {
        content: data.message?.content || '',
        usage: data.prompt_eval_count || data.eval_count ? {
          promptTokens: data.prompt_eval_count || 0,
          completionTokens: data.eval_count || 0,
          totalTokens: (data.prompt_eval_count || 0) + (data.eval_count || 0)
        } : undefined
      }
    }
  }

  /**
   * 调用OpenAI兼容API
   */
  private async callOpenAICompatible(
    messages: ChatMessage[],
    settings: ReturnType<typeof SettingsService.getInstance>['getSettings'],
    model: string,
    temperature: number,
    maxTokens: number,
    options?: { stream?: boolean; onChunk?: (chunk: string) => void }
  ): Promise<LLMResponse> {
    // 支持流式
    if (options?.stream && options.onChunk) {
      const response = await fetch(`${settings.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: true
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`API error: ${error}`)
      }

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let fullContent = ''

      if (!reader) {
        throw new Error('Response body is null')
      }

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          const chunk = decoder.decode(value, { stream: true })
          const lines = chunk.split('\n').filter(line => line.trim() !== '')

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6)
              if (data === '[DONE]') continue
              
              try {
                const parsed = JSON.parse(data)
                const content = parsed.choices?.[0]?.delta?.content || ''
                if (content) {
                  fullContent += content
                  options.onChunk(content)
                }
              } catch (e) {
                // 忽略解析错误
              }
            }
          }
        }
      } finally {
        reader.releaseLock()
      }

      return { content: fullContent }
    } else {
      const response = await fetch(`${settings.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens
        })
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`API error: ${error}`)
      }

      const data = await response.json()
      
      return {
        content: data.choices[0]?.message?.content || '',
        usage: data.usage ? {
          promptTokens: data.usage.prompt_tokens || 0,
          completionTokens: data.usage.completion_tokens || 0,
          totalTokens: data.usage.total_tokens || 0
        } : undefined
      }
    }
  }

  /**
   * 测试API连接
   */
  public async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const response = await this.chat([
        { role: 'user', content: 'Hello' }
      ], {
        maxTokens: 10
      })
      
      return {
        success: response.content.length > 0
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }
}

export { LLMService }