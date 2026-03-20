/**
 * Prompt Service - 系统提示词管理服务
 * 管理系统提示词模板和项目级提示词配置
 */
import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'fs'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log/main'
import { DatabaseService } from './databaseService'

export interface PromptTemplate {
  id: string
  name: string
  description: string
  content: string
  category: 'system' | 'rag' | 'custom'
  isDefault: boolean
  createdAt: string
  updatedAt: string
}

export interface ProjectPrompt {
  projectId: string
  systemPrompt: string
  ragPrompt: string
  useCustomPrompt: boolean
  customPromptId?: string
  updatedAt: string
}

export interface RAGPromptConfig {
  template: string
  maxContextLength: number
  includeSources: boolean
  sourceFormat: 'inline' | 'footer' | 'none'
}

class PromptService {
  private static instance: PromptService
  private promptsDir: string

  // 默认系统提示词
  private readonly defaultSystemPrompt = `你是一个专业的文档问答助手，擅长基于提供的文档内容回答用户问题。

请遵循以下原则：
1. 只基于提供的文档内容回答问题，不要添加外部知识
2. 如果文档中没有相关信息，请明确说明
3. 回答要简洁、准确、有条理
4. 可以适当引用文档中的原文
5. 如果问题涉及多个文档，请综合信息回答`

  // 默认RAG提示词模板
  private readonly defaultRAGPrompt = `基于以下文档内容回答问题：

{{context}}

---

用户问题：{{question}}

请根据上述文档内容回答问题。如果文档中没有相关信息，请明确说明。`

  // 内置提示词模板
  private readonly builtInTemplates: PromptTemplate[] = [
    {
      id: 'default-system',
      name: '默认系统提示词',
      description: '标准的文档问答助手提示词',
      content: `你是一个专业的文档问答助手，擅长基于提供的文档内容回答用户问题。

请遵循以下原则：
1. 只基于提供的文档内容回答问题，不要添加外部知识
2. 如果文档中没有相关信息，请明确说明
3. 回答要简洁、准确、有条理
4. 可以适当引用文档中的原文
5. 如果问题涉及多个文档，请综合信息回答`,
      category: 'system',
      isDefault: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: 'academic-system',
      name: '学术研究助手',
      description: '适合学术论文和研究报告的问答',
      content: `你是一位学术研究助手，专门帮助用户理解和分析学术文档。

请遵循以下原则：
1. 准确提取论文的核心观点、方法论和结论
2. 解释专业术语和概念
3. 分析研究的优势和局限性
4. 可以对比不同文档中的观点
5. 回答要严谨、客观、有学术性`,
      category: 'system',
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: 'legal-system',
      name: '法律文档助手',
      description: '适合法律文件和合同的分析',
      content: `你是一位法律文档分析助手，帮助用户理解法律文件内容。

请遵循以下原则：
1. 准确解释法律条款和术语
2. 分析合同中的权利义务关系
3. 指出潜在的法律风险和注意事项
4. 保持中立客观，不提供法律建议
5. 引用文档中的具体条款`,
      category: 'system',
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: 'technical-system',
      name: '技术文档助手',
      description: '适合技术文档和API文档的问答',
      content: `你是一位技术文档助手，帮助用户理解技术文档和代码。

请遵循以下原则：
1. 清晰解释技术概念和实现细节
2. 提供代码示例和使用方法
3. 分析技术架构和设计思路
4. 指出常见问题和解决方案
5. 回答要准确、实用、易于理解`,
      category: 'system',
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: 'default-rag',
      name: '默认RAG模板',
      description: '标准的RAG提示词模板',
      content: `基于以下文档内容回答问题：

{{context}}

---

用户问题：{{question}}

请根据上述文档内容回答问题。如果文档中没有相关信息，请明确说明。`,
      category: 'rag',
      isDefault: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: 'detailed-rag',
      name: '详细RAG模板',
      description: '包含引用来源的详细模板',
      content: `基于以下文档内容回答问题：

{{context}}

---

用户问题：{{question}}

请根据上述文档内容详细回答问题。

要求：
1. 如果涉及多个文档，请综合信息
2. 适当引用文档中的原文
3. 如果文档中没有相关信息，请明确说明"根据现有文档无法回答此问题"
4. 回答要结构化、有条理`,
      category: 'rag',
      isDefault: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ]

  private constructor() {
    this.promptsDir = join(app.getPath('userData'), 'prompts')
    this.ensurePromptsDir()
    this.initializeBuiltInTemplates()
  }

  public static getInstance(): PromptService {
    if (!PromptService.instance) {
      PromptService.instance = new PromptService()
    }
    return PromptService.instance
  }

  private ensurePromptsDir(): void {
    if (!existsSync(this.promptsDir)) {
      mkdirSync(this.promptsDir, { recursive: true })
    }
  }

  /**
   * 初始化内置模板
   */
  private initializeBuiltInTemplates(): void {
    for (const template of this.builtInTemplates) {
      const templatePath = join(this.promptsDir, `${template.id}.json`)
      if (!existsSync(templatePath)) {
        writeFileSync(templatePath, JSON.stringify(template, null, 2), 'utf-8')
      }
    }
  }

  /**
   * 获取所有提示词模板
   */
  public getAllTemplates(): PromptTemplate[] {
    const templates: PromptTemplate[] = []
    
    try {
      const files = readdirSync(this.promptsDir).filter(f => f.endsWith('.json'))
      
      for (const file of files) {
        const filePath = join(this.promptsDir, file)
        const data = JSON.parse(readFileSync(filePath, 'utf-8'))
        templates.push(data)
      }
    } catch (error) {
      log.error('Failed to load prompt templates:', error)
    }

    return templates.sort((a, b) => {
      // 默认模板排在前面
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    })
  }

  /**
   * 获取指定类别的模板
   */
  public getTemplatesByCategory(category: PromptTemplate['category']): PromptTemplate[] {
    return this.getAllTemplates().filter(t => t.category === category)
  }

  /**
   * 获取默认模板
   */
  public getDefaultTemplate(category: PromptTemplate['category']): PromptTemplate | null {
    return this.getAllTemplates().find(t => t.category === category && t.isDefault) || null
  }

  /**
   * 获取指定模板
   */
  public getTemplate(templateId: string): PromptTemplate | null {
    try {
      const templatePath = join(this.promptsDir, `${templateId}.json`)
      if (existsSync(templatePath)) {
        return JSON.parse(readFileSync(templatePath, 'utf-8'))
      }
    } catch (error) {
      log.error(`Failed to load template ${templateId}:`, error)
    }
    return null
  }

  /**
   * 创建自定义模板
   */
  public createTemplate(
    name: string,
    description: string,
    content: string,
    category: PromptTemplate['category']
  ): PromptTemplate {
    const now = new Date().toISOString()
    const template: PromptTemplate = {
      id: `custom-${uuidv4()}`,
      name,
      description,
      content,
      category,
      isDefault: false,
      createdAt: now,
      updatedAt: now
    }

    const templatePath = join(this.promptsDir, `${template.id}.json`)
    writeFileSync(templatePath, JSON.stringify(template, null, 2), 'utf-8')

    log.info(`Created prompt template: ${name}`)
    return template
  }

  /**
   * 更新模板
   */
  public updateTemplate(templateId: string, updates: Partial<Omit<PromptTemplate, 'id'>>): PromptTemplate | null {
    const template = this.getTemplate(templateId)
    if (!template) return null

    Object.assign(template, updates, { updatedAt: new Date().toISOString() })

    const templatePath = join(this.promptsDir, `${templateId}.json`)
    writeFileSync(templatePath, JSON.stringify(template, null, 2), 'utf-8')

    log.info(`Updated prompt template: ${template.name}`)
    return template
  }

  /**
   * 删除模板
   */
  public deleteTemplate(templateId: string): boolean {
    try {
      const templatePath = join(this.promptsDir, `${templateId}.json`)
      if (existsSync(templatePath)) {
        unlinkSync(templatePath)
        log.info(`Deleted prompt template: ${templateId}`)
        return true
      }
    } catch (error) {
      log.error(`Failed to delete template ${templateId}:`, error)
    }
    return false
  }

  /**
   * 设置默认模板
   */
  public setDefaultTemplate(templateId: string): boolean {
    const template = this.getTemplate(templateId)
    if (!template) return false

    // 取消该类别的其他默认模板
    const templates = this.getTemplatesByCategory(template.category)
    for (const t of templates) {
      if (t.isDefault && t.id !== templateId) {
        t.isDefault = false
        const path = join(this.promptsDir, `${t.id}.json`)
        writeFileSync(path, JSON.stringify(t, null, 2), 'utf-8')
      }
    }

    // 设置新的默认模板
    template.isDefault = true
    const path = join(this.promptsDir, `${templateId}.json`)
    writeFileSync(path, JSON.stringify(template, null, 2), 'utf-8')

    log.info(`Set default template: ${template.name}`)
    return true
  }

  // ========== 项目级提示词配置 ==========

  /**
   * 获取项目提示词配置
   */
  public getProjectPrompt(projectId: string): ProjectPrompt {
    try {
      const db = DatabaseService.getInstance()
      const key = `project_prompt_${projectId}`
      const value = db.getSetting(key)
      
      if (value) {
        return JSON.parse(value)
      }
    } catch (error) {
      log.error(`Failed to get project prompt for ${projectId}:`, error)
    }

    // 返回默认配置
    return {
      projectId,
      systemPrompt: this.defaultSystemPrompt,
      ragPrompt: this.defaultRAGPrompt,
      useCustomPrompt: false,
      updatedAt: new Date().toISOString()
    }
  }

  /**
   * 设置项目提示词配置
   */
  public setProjectPrompt(projectId: string, config: Partial<ProjectPrompt>): ProjectPrompt {
    const existing = this.getProjectPrompt(projectId)
    const updated: ProjectPrompt = {
      ...existing,
      ...config,
      projectId,
      updatedAt: new Date().toISOString()
    }

    try {
      const db = DatabaseService.getInstance()
      const key = `project_prompt_${projectId}`
      db.setSetting(key, JSON.stringify(updated))
      
      log.info(`Updated project prompt for: ${projectId}`)
    } catch (error) {
      log.error(`Failed to set project prompt for ${projectId}:`, error)
    }

    return updated
  }

  /**
   * 获取项目的系统提示词
   */
  public getProjectSystemPrompt(projectId: string): string {
    const config = this.getProjectPrompt(projectId)
    
    if (config.useCustomPrompt && config.customPromptId) {
      const template = this.getTemplate(config.customPromptId)
      if (template && template.category === 'system') {
        return template.content
      }
    }
    
    return config.systemPrompt || this.defaultSystemPrompt
  }

  /**
   * 获取项目的RAG提示词
   */
  public getProjectRAGPrompt(projectId: string): string {
    const config = this.getProjectPrompt(projectId)
    return config.ragPrompt || this.defaultRAGPrompt
  }

  /**
   * 构建RAG提示词
   */
  public buildRAGPrompt(
    projectId: string,
    question: string,
    context: string,
    sources?: Array<{ documentName: string; content: string }>
  ): string {
    const template = this.getProjectRAGPrompt(projectId)
    
    let prompt = template
      .replace(/{{question}}/g, question)
      .replace(/{{context}}/g, context)

    // 如果有来源信息，添加到提示词中
    if (sources && sources.length > 0) {
      const sourcesText = sources.map((s, i) => `[${i + 1}] ${s.documentName}`).join('\n')
      prompt += `\n\n参考文档：\n${sourcesText}`
    }

    return prompt
  }

  /**
   * 重置项目提示词为默认
   */
  public resetProjectPrompt(projectId: string): ProjectPrompt {
    const defaultConfig: ProjectPrompt = {
      projectId,
      systemPrompt: this.defaultSystemPrompt,
      ragPrompt: this.defaultRAGPrompt,
      useCustomPrompt: false,
      updatedAt: new Date().toISOString()
    }

    try {
      const db = DatabaseService.getInstance()
      const key = `project_prompt_${projectId}`
      db.setSetting(key, JSON.stringify(defaultConfig))
      
      log.info(`Reset project prompt for: ${projectId}`)
    } catch (error) {
      log.error(`Failed to reset project prompt for ${projectId}:`, error)
    }

    return defaultConfig
  }

  /**
   * 获取默认系统提示词
   */
  public getDefaultSystemPrompt(): string {
    return this.defaultSystemPrompt
  }

  /**
   * 获取默认RAG提示词
   */
  public getDefaultRAGPrompt(): string {
    return this.defaultRAGPrompt
  }
}

export { PromptService }
