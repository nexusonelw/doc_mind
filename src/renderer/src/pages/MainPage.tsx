/**
 * MainPage - 主页面
 * 支持流式输出和Markdown渲染
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import ReactMarkdown from 'react-markdown'
import SettingsModal from '../components/SettingsModal'
import AddDocumentModal from '../components/AddDocumentModal'
import ModelManagerModal from '../components/ModelManagerModal'
import './MainPage.css'

interface Project {
  id: string
  name: string
  description?: string
  documentCount: number
  createdAt: string
}

interface Document {
  id: string
  name: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
}

interface ChatMessage {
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

interface ProcessLog {
  projectId: string
  documentId: string | null
  level: 'info' | 'warn' | 'error'
  message: string
  timestamp: string
}

function OcrModeView({ onBack }: { onBack: () => void }) {
  const [selectedFiles, setSelectedFiles] = useState<Array<{ name: string; path: string; status: string; progress?: number; error?: string; docId?: string }>>([])
  const [outputDir, setOutputDir] = useState<string>('')
  const [processing, setProcessing] = useState(false)
  const [logs, setLogs] = useState<ProcessLog[]>([])

  useEffect(() => {
    const pureProgressHandler = (_event: any, data: any) => {
      if (data.status === 'all_completed') {
        setProcessing(false)
        return
      }
      setSelectedFiles(prev => prev.map(f => {
        if (f.path === data.filePath) {
          return { ...f, status: data.status, error: data.error, docId: data.docId }
        }
        return f
      }))
    }

    const logHandler = (_event: any, data: any) => {
      if (data.projectId === 'pure_ocr') {
        setLogs(prev => [data, ...prev].slice(0, 200))
      }
    }

    const progressHandler = (_event: any, data: any) => {
      setSelectedFiles(prev => prev.map(f => {
        if (f.docId === data.documentId) {
          return { ...f, progress: data.total > 0 ? Math.round((data.progress / data.total) * 100) : 0 }
        }
        return f
      }))
    }

    window.electron.ipcRenderer.on('ocr:pureProgress', pureProgressHandler)
    window.electron.ipcRenderer.on('document:processLog', logHandler)
    window.electron.ipcRenderer.on('document:progress', progressHandler)

    return () => {
      window.electron.ipcRenderer.removeListener('ocr:pureProgress', pureProgressHandler)
      window.electron.ipcRenderer.removeListener('document:processLog', logHandler)
      window.electron.ipcRenderer.removeListener('document:progress', progressHandler)
    }
  }, [])

  const handleSelectFiles = async () => {
    const filePaths = await window.api.file.selectFiles([
      { name: 'Documents', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'html', 'htm', 'txt', 'md', 'csv', 'json'] },
      { name: 'All Files', extensions: ['*'] }
    ])
    if (filePaths && filePaths.length > 0) {
      const newFiles = filePaths.map((path: string) => ({
        name: path.split(/[\\/]/).pop() || path,
        path,
        status: 'pending'
      }))
      setSelectedFiles(prev => {
        const existingPaths = new Set(prev.map(f => f.path))
        const added = newFiles.filter(f => !existingPaths.has(f.path))
        return [...prev, ...added]
      })
    }
  }

  const handleSelectOutputDir = async () => {
    const dir = await window.api.file.selectDirectory()
    if (dir) {
      setOutputDir(dir)
    }
  }

  const handleStart = async () => {
    if (selectedFiles.length === 0) return
    if (!outputDir) {
      alert('请选择输出目录')
      return
    }
    setProcessing(true)
    const pendingPaths = selectedFiles.filter(f => f.status === 'pending' || f.status === 'failed').map(f => f.path)
    setSelectedFiles(prev => prev.map(f => pendingPaths.includes(f.path) ? { ...f, status: 'queued' } : f))
    await window.api.ocr.startPureBatch(pendingPaths, outputDir)
  }

  const handleStop = (docId?: string) => {
    if (docId) {
      window.api.ocr.stopPureTask(docId)
    }
  }

  const handleRemove = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index))
  }

  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp)
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  }

  return (
    <div className="ocr-mode-view">
      <div className="ocr-mode-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button className="btn btn-secondary btn-sm" onClick={onBack}>
            &lt; 返回主页面
          </button>
          <h2>纯本地批量 OCR 模式</h2>
        </div>
      </div>

      <div className="ocr-mode-content">
        <div className="ocr-mode-left">
          <div className="ocr-mode-controls">
            <div className="form-group">
              <label className="form-label">输出目录</label>
              <div className="input-wrapper" style={{ display: 'flex', gap: '8px' }}>
                <input type="text" className="input" value={outputDir} readOnly placeholder="请选择 OCR 结果保存目录" />
                <button className="btn btn-secondary" onClick={handleSelectOutputDir} style={{ whiteSpace: 'nowrap' }}>选择目录</button>
              </div>
            </div>

            <div className="ocr-actions" style={{ display: 'flex', gap: '12px', marginTop: '16px' }}>
              <button className="btn btn-secondary" onClick={handleSelectFiles} disabled={processing}>
                添加文件
              </button>
              <button className="btn btn-primary" onClick={handleStart} disabled={processing || selectedFiles.length === 0 || !outputDir}>
                {processing ? '处理中...' : '开始识别'}
              </button>
            </div>
          </div>

          <div className="ocr-file-list">
            <h3>文件列表 ({selectedFiles.length})</h3>
            {selectedFiles.map((file, idx) => (
              <div key={idx} className="ocr-file-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ wordBreak: 'break-all', marginRight: '16px' }}>{file.name}</strong>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                    <span className={`ocr-status-badge ${file.status}`}>{
                      file.status === 'pending' ? '待处理' :
                      file.status === 'queued' ? '排队中' :
                      file.status === 'processing' ? '处理中' :
                      file.status === 'completed' ? '完成' :
                      file.status === 'failed' ? '失败' : file.status
                    }</span>
                    {file.status === 'processing' && file.docId && (
                      <button className="btn btn-secondary btn-sm" onClick={() => handleStop(file.docId)} style={{ padding: '2px 8px', height: '24px', fontSize: '12px' }}>停止</button>
                    )}
                    {!processing && (
                      <button className="btn btn-danger btn-sm" onClick={() => handleRemove(idx)} style={{ padding: '2px 8px', height: '24px', fontSize: '12px' }}>移除</button>
                    )}
                  </div>
                </div>
                {file.status === 'processing' && typeof file.progress === 'number' && (
                  <div style={{ marginTop: '12px' }}>
                    <div className="progress-bar"><div className="progress-bar-fill" style={{ width: `${file.progress}%` }}></div></div>
                  </div>
                )}
                {file.error && <div style={{ color: 'var(--color-error)', fontSize: '12px', marginTop: '8px', fontWeight: 600 }}>{file.error}</div>}
              </div>
            ))}
          </div>
        </div>

        <div className="ocr-mode-right">
          <h3>处理日志</h3>
          <div className="process-log-panel" style={{ flex: 1, margin: 0 }}>
            <div className="process-log-list">
              {logs.map((log, idx) => (
                <div key={idx} className={`process-log-item ${log.level}`}>
                  <span className="process-log-time">{formatTime(log.timestamp)}</span>
                  <span className="process-log-message">{log.message}</span>
                </div>
              ))}
              {logs.length === 0 && <div className="process-log-empty">暂无日志</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function MainPage() {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)
  const [documents, setDocuments] = useState<Document[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputMessage, setInputMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [showAddDocument, setShowAddDocument] = useState(false)
  const [showCreateProject, setShowCreateProject] = useState(false)
  const [showModelManager, setShowModelManager] = useState(false)
  const [showOcrMode, setShowOcrMode] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [processLogs, setProcessLogs] = useState<ProcessLog[]>([])
  const [docProgress, setDocProgress] = useState<Record<string, { progress: number; total: number }>>({})
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([])
  const messagesEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    loadProjects()
  }, [])

  useEffect(() => {
    if (selectedProject) {
      loadDocuments(selectedProject.id)
      loadChatHistory(selectedProject.id)
      setSelectedDocumentIds([])
    }
  }, [selectedProject])

  useEffect(() => {
    setSelectedDocumentIds((prev) => prev.filter((id) => documents.some((doc) => doc.id === id)))
  }, [documents])

  useEffect(() => {
    if (!selectedProject) return
    const hasProcessing = documents.some((doc) => doc.status === 'pending' || doc.status === 'processing')
    if (!hasProcessing) return

    const timer = window.setInterval(() => {
      void loadDocuments(selectedProject.id)
    }, 2000)

    return () => {
      window.clearInterval(timer)
    }
  }, [documents, selectedProject])

  useEffect(() => {
    scrollToBottom()
  }, [messages, streamingContent])

  // 设置流式输出监听
  useEffect(() => {
    // 监听流式输出
    window.api.chat.onStreamChunk((data) => {
      setStreamingContent(prev => prev + data.chunk)
    })

    // 监听错误
    window.api.chat.onStreamError((data) => {
      console.error('Stream error:', data.error)
      setLoading(false)
    })
  }, [])

  useEffect(() => {
    window.api.document.onProcessLog((data) => {
      setProcessLogs((prev) => [data, ...prev].slice(0, 200))
    })

    window.api.document.onProgress((data) => {
      setDocProgress(prev => ({
        ...prev,
        [data.documentId]: { progress: data.progress, total: data.total }
      }))
    })
  }, [])

  const loadProjects = async () => {
    try {
      const projectList = await window.api.project.list()
      setProjects(projectList)
      if (projectList.length > 0 && !selectedProject) {
        setSelectedProject(projectList[0])
      }
    } catch (error) {
      console.error('Failed to load projects:', error)
    }
  }

  const loadDocuments = async (projectId: string) => {
    try {
      const docs = await window.api.document.list(projectId)
      setDocuments(docs)
    } catch (error) {
      console.error('Failed to load documents:', error)
    }
  }

  const loadChatHistory = async (projectId: string) => {
    try {
      const history = await window.api.chat.getHistory(projectId)
      setMessages(history)
    } catch (error) {
      console.error('Failed to load chat history:', error)
    }
  }

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  const handleCreateProject = () => {
    setNewProjectName('')
    setShowCreateProject(true)
  }

  const handleConfirmCreateProject = async () => {
    if (!newProjectName.trim()) return
    
    try {
      const newProject = await window.api.project.create(newProjectName.trim())
      setProjects([...projects, { ...newProject, documentCount: 0 }])
      setSelectedProject(newProject)
      setShowCreateProject(false)
      setNewProjectName('')
    } catch (error) {
      console.error('Failed to create project:', error)
    }
  }

  const handleDeleteDocument = async (documentId: string) => {
    if (!confirm('确定要删除此文档吗？')) return
    try {
      await window.api.document.delete(documentId)
      if (selectedProject) {
        loadDocuments(selectedProject.id)
      }
    } catch (error) {
      console.error('Failed to delete document:', error)
    }
  }

  const toggleDocumentSelection = (documentId: string) => {
    setSelectedDocumentIds((prev) => (
      prev.includes(documentId) ? prev.filter((id) => id !== documentId) : [...prev, documentId]
    ))
  }

  const toggleSelectAllDocuments = () => {
    const selectable = documents.map((doc) => doc.id)
    const allSelected = selectable.length > 0 && selectable.every((id) => selectedDocumentIds.includes(id))
    setSelectedDocumentIds(allSelected ? [] : selectable)
  }

  const handleBatchDeleteDocuments = async () => {
    if (selectedDocumentIds.length === 0) return
    if (!confirm(`确定删除选中的 ${selectedDocumentIds.length} 个文档吗？`)) return

    try {
      const result = await window.api.document.batchDelete(selectedDocumentIds)
      if (!result?.success) {
        throw new Error(result?.error || '批量删除失败')
      }
      setSelectedDocumentIds([])
      if (selectedProject) {
        loadDocuments(selectedProject.id)
      }
    } catch (error) {
      console.error('Failed to batch delete documents:', error)
    }
  }

  const handleDeleteProject = async (projectId: string) => {
    try {
      await window.api.project.delete(projectId)
      const newProjects = projects.filter(p => p.id !== projectId)
      setProjects(newProjects)
      if (selectedProject?.id === projectId) {
        setSelectedProject(newProjects[0] || null)
      }
    } catch (error) {
      console.error('Failed to delete project:', error)
    }
  }

  const handleSendMessage = useCallback(async () => {
    if (!inputMessage.trim() || !selectedProject || loading) return

    const userMessage: ChatMessage = {
      id: `temp_${Date.now()}`,
      role: 'user',
      content: inputMessage,
      timestamp: new Date().toISOString()
    }

    setMessages(prev => [...prev, userMessage])
    setInputMessage('')
    setLoading(true)
    setStreamingContent('')

    try {
      // 使用流式输出 - 监听器已在useEffect中设置
      const response = await window.api.chat.stream(selectedProject.id, inputMessage)
      
      // 流式输出通过streamingContent状态实时显示
      // 响应返回后（流式完成），将最终内容添加到消息列表
      // 使用streamingContent是因为它是实时更新的完整内容
      setTimeout(() => {
        setMessages(prev => [...prev, {
          id: response.id || `msg_${Date.now()}`,
          role: 'assistant',
          content: response.content,
          timestamp: response.timestamp || new Date().toISOString(),
          toolCalls: response.toolCalls
        }])
      }, 100)
    } catch (error) {
      console.error('Failed to send message:', error)
      // 添加错误消息
      setMessages(prev => [...prev, {
        id: `error_${Date.now()}`,
        role: 'assistant',
        content: `抱歉，处理您的请求时发生错误：${error instanceof Error ? error.message : '未知错误'}`,
        timestamp: new Date().toISOString()
      }])
    } finally {
      setLoading(false)
      setStreamingContent('')
    }
  }, [inputMessage, selectedProject, loading, streamingContent])

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSendMessage()
    }
  }

  const handleClearHistory = async () => {
    if (!selectedProject) return
    if (confirm('确定要清空聊天记录吗？')) {
      try {
        await window.api.chat.clearHistory(selectedProject.id)
        setMessages([])
      } catch (error) {
        console.error('Failed to clear history:', error)
      }
    }
  }

  const handleDocumentAdded = () => {
    if (selectedProject) {
      loadDocuments(selectedProject.id)
    }
  }

  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp)
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }

  // 渲染消息内容（支持Markdown）
  const renderMessageContent = (content: string) => {
    return (
      <ReactMarkdown
        components={{
          code: ({ className, children, ...props }) => {
            const match = /language-(\w+)/.exec(className || '')
            const isInline = !match
            return isInline ? (
              <code className={className} {...props}>{children}</code>
            ) : (
              <pre className="code-block">
                <code className={className} {...props}>
                  {children}
                </code>
              </pre>
            )
          },
          pre: ({ children }) => <>{children}</>
        }}
      >
        {content}
      </ReactMarkdown>
    )
  }

  return (
    <div className="main-page">
      {/* 头部 */}
      <header className="main-header">
        <div className="main-header-left">
          <div className="logo">
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="28" height="28">
              <rect x="2" y="4" width="20" height="16" rx="2" stroke="#000000" strokeWidth="2" fill="#00BCD4"/>
              <path d="M6 10h12M6 14h8" stroke="#000000" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <span className="logo-text">DocMind</span>
          </div>
        </div>
        <div className="main-header-right">
          <button className="settings-btn" onClick={() => setShowOcrMode(true)}>
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
              <path d="M4 4h16v16H4z" stroke="currentColor" strokeWidth="2"/>
              <path d="M8 12h8M8 8h8M8 16h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            OCR 模式
          </button>
          <button className="settings-btn" onClick={() => setShowModelManager(true)}>
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" stroke="currentColor" strokeWidth="2" fill="none"/>
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" stroke="currentColor" strokeWidth="2" fill="none"/>
              <line x1="12" y1="22.08" x2="12" y2="12" stroke="currentColor" strokeWidth="2"/>
            </svg>
            模型
          </button>
          <button className="settings-btn" onClick={() => setShowSettings(true)}>
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2"/>
              <path d="M12 1v4M12 19v4M1 12h4M19 12h4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            设置
          </button>
        </div>
      </header>

      {/* 主内容区 */}
      <div style={{ display: showOcrMode ? 'flex' : 'none', flex: 1, overflow: 'hidden' }}>
        <OcrModeView onBack={() => setShowOcrMode(false)} />
      </div>
      <div className="main-content" style={{ display: showOcrMode ? 'none' : 'flex' }}>
        {/* 侧边栏 */}
        <aside className="sidebar">
          <div className="sidebar-header">
            <span className="sidebar-title">项目</span>
            <button className="btn btn-primary btn-sm" onClick={handleCreateProject}>
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
                <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
              新建
            </button>
          </div>
          <div className="sidebar-content">
            <div className="project-list">
              {projects.map(project => (
                <div 
                  key={project.id}
                  className={`project-item ${selectedProject?.id === project.id ? 'active' : ''}`}
                  onClick={() => setSelectedProject(project)}
                >
                  <div className="project-item-icon">
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
                      <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" stroke="currentColor" strokeWidth="2"/>
                    </svg>
                  </div>
                  <div className="project-item-info">
                    <div className="project-item-name">{project.name}</div>
                    <div className="project-item-meta">{project.documentCount} 个文档</div>
                  </div>
                  <button 
                    className="project-delete-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDeleteProject(project.id)
                    }}
                    title="删除项目"
                  >
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="14" height="14">
                      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" stroke="currentColor" strokeWidth="2"/>
                    </svg>
                  </button>
                </div>
              ))}
              {projects.length === 0 && (
                <div className="empty-state-small">
                  <p>暂无项目</p>
                  <button className="btn btn-secondary btn-sm" onClick={handleCreateProject}>
                    创建第一个项目
                  </button>
                </div>
              )}
            </div>

            {/* 文档列表 */}
            {selectedProject && (
              <div className="document-list">
                <div className="document-list-header">
                  <div className="document-list-header-left">
                    <label className="document-select-all">
                      <input
                        type="checkbox"
                        checked={
                          documents.length > 0 &&
                          documents.every((doc) => selectedDocumentIds.includes(doc.id))
                        }
                        onChange={toggleSelectAllDocuments}
                      />
                      <span>文档列表</span>
                    </label>
                  </div>
                  <div className="document-list-header-actions">
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={handleBatchDeleteDocuments}
                      disabled={selectedDocumentIds.length === 0}
                      title="删除选中文档"
                    >
                      删除所选
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowAddDocument(true)}
                    >
                      <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="14" height="14">
                        <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                      </svg>
                      添加
                    </button>
                  </div>
                </div>
                {documents.map(doc => {
                  const isProcessing = doc.status === 'processing' || doc.status === 'pending'
                  const progressData = docProgress[doc.id]
                  const progressPercent = progressData && progressData.total > 0
                    ? Math.round((progressData.progress / progressData.total) * 100)
                    : 0

                  return (
                    <div key={doc.id} className="document-item-container">
                      <div className="document-item">
                        <input
                          type="checkbox"
                          className="document-select-checkbox"
                          checked={selectedDocumentIds.includes(doc.id)}
                          onChange={() => toggleDocumentSelection(doc.id)}
                          title="选择文档"
                        />
                        <span className="document-item-icon">📄</span>
                        <span className="document-item-name" title={doc.name}>{doc.name}</span>
                        <span className={`document-item-status ${doc.status}`} title={doc.status}></span>

                        <div className="document-item-actions">
                          {isProcessing && (
                            <button
                              className="document-action-btn stop-btn"
                              onClick={(e) => {
                                e.stopPropagation()
                                window.api.document.stop(doc.id)
                              }}
                              title="停止处理"
                            >
                              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="14" height="14">
                                <rect x="6" y="6" width="12" height="12" fill="currentColor" rx="1"/>
                              </svg>
                            </button>
                          )}
                          <button
                            className="document-action-btn delete-btn"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteDocument(doc.id)
                            }}
                            title="删除文档"
                          >
                            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="14" height="14">
                              <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" stroke="currentColor" strokeWidth="2"/>
                            </svg>
                          </button>
                        </div>
                      </div>
                      {isProcessing && progressData && (
                        <div className="document-progress-container">
                          <div className="document-progress-bar">
                            <div
                              className="document-progress-fill"
                              style={{ width: `${progressPercent}%` }}
                            ></div>
                          </div>
                          <span className="document-progress-text">
                            {progressData.progress} / {progressData.total} 页 ({progressPercent}%)
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })}
                {documents.length === 0 && (
                  <div className="empty-state-tiny">
                    <p>暂无文档</p>
                  </div>
                )}

                <div className="process-log-panel">
                  <div className="process-log-header">执行日志</div>
                  <div className="process-log-list">
                    {processLogs
                      .filter((log) => log.projectId === selectedProject.id)
                      .slice(0, 50)
                      .map((log, index) => (
                        <div key={`${log.timestamp}-${index}`} className={`process-log-item ${log.level}`}>
                          <span className="process-log-time">{formatTime(log.timestamp)}</span>
                          <span className="process-log-message">{log.message}</span>
                        </div>
                      ))}
                    {processLogs.filter((log) => log.projectId === selectedProject.id).length === 0 && (
                      <div className="process-log-empty">暂无执行日志</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* 聊天区域 */}
        <main className="chat-area">
          {selectedProject ? (
            <>
              <div className="chat-header">
                <div className="chat-header-title">
                  <span>{selectedProject.name}</span>
                  <span className="chat-header-subtitle">· 智能问答</span>
                </div>
                <div className="chat-header-actions">
                  <button className="btn btn-secondary btn-sm" onClick={handleClearHistory}>
                    清空记录
                  </button>
                </div>
              </div>
              <div className="chat-messages">
                {messages.length === 0 && (
                  <div className="chat-empty-state">
                    <div className="chat-empty-icon">
                      <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="48" height="48">
                        <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2v10z" stroke="currentColor" strokeWidth="2"/>
                      </svg>
                    </div>
                    <h3>开始对话</h3>
                    <p>基于 {selectedProject.name} 中的文档进行智能问答</p>
                  </div>
                )}
                {messages.map(message => (
                  <div key={message.id} className={`chat-message ${message.role}`}>
                    <div className="chat-message-avatar">
                      {message.role === 'user' ? '👤' : '🤖'}
                    </div>
                    <div className="chat-message-content">
                      <div className="chat-message-text">
                        {renderMessageContent(message.content)}
                      </div>
                      {message.toolCalls && message.toolCalls.length > 0 && (
                        <div className="chat-message-tools">
                          {message.toolCalls.map((tc, idx) => (
                            <div key={idx} className="tool-call-item">
                              <div className="tool-call-header">
                                <span>工具调用: <strong>{tc.name}</strong></span>
                              </div>
                              <div className="tool-call-details">
                                <details>
                                  <summary>参数与结果</summary>
                                  <div className="tool-call-params">
                                    <strong>参数:</strong>
                                    <pre>{JSON.stringify(tc.parameters, null, 2)}</pre>
                                  </div>
                                  <div className="tool-call-result">
                                    <strong>结果:</strong>
                                    <pre>{JSON.stringify(tc.result, null, 2)}</pre>
                                  </div>
                                </details>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="chat-message-time">{formatTime(message.timestamp)}</div>
                    </div>
                  </div>
                ))}
                {/* 流式输出显示 */}
                {streamingContent && (
                  <div className="chat-message assistant">
                    <div className="chat-message-avatar">🤖</div>
                    <div className="chat-message-content">
                      <div className="chat-message-text">
                        {renderMessageContent(streamingContent)}
                        <span className="typing-cursor">▊</span>
                      </div>
                    </div>
                  </div>
                )}
                {loading && !streamingContent && (
                  <div className="chat-message assistant">
                    <div className="chat-message-avatar">🤖</div>
                    <div className="chat-message-content">
                      <div className="chat-message-text typing">
                        <span className="typing-dot"></span>
                        <span className="typing-dot"></span>
                        <span className="typing-dot"></span>
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
              <div className="chat-input-area">
                <div className="chat-input-container">
                  <textarea
                    className="chat-input"
                    placeholder="输入消息，按 Enter 发送..."
                    value={inputMessage}
                    onChange={(e) => setInputMessage(e.target.value)}
                    onKeyPress={handleKeyPress}
                    disabled={loading}
                    rows={1}
                  />
                  <button 
                    className="btn btn-primary"
                    onClick={handleSendMessage}
                    disabled={!inputMessage.trim() || loading}
                  >
                    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
                      <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon">📚</div>
              <h2 className="empty-state-title">欢迎使用 DocMind</h2>
              <p className="empty-state-description">
                选择或创建一个项目开始使用
              </p>
              <button className="btn btn-primary" onClick={handleCreateProject}>
                创建项目
              </button>
            </div>
          )}
        </main>
      </div>

      {/* 设置弹窗 */}
      {showSettings && (
        <SettingsModal onClose={() => setShowSettings(false)} />
      )}

      {/* 模型管理弹窗 */}
      {showModelManager && (
        <ModelManagerModal onClose={() => setShowModelManager(false)} />
      )}

      {/* 添加文档弹窗 */}
      {showAddDocument && selectedProject && (
        <AddDocumentModal 
          projectId={selectedProject.id}
          onClose={() => setShowAddDocument(false)}
          onSuccess={handleDocumentAdded}
        />
      )}

      {/* 创建项目弹窗 */}
      {showCreateProject && (
        <div className="modal-overlay" onClick={() => setShowCreateProject(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">创建新项目</h3>
              <button className="modal-close" onClick={() => setShowCreateProject(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">项目名称</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="输入项目名称..."
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && handleConfirmCreateProject()}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowCreateProject(false)}>
                取消
              </button>
              <button 
                className="btn btn-primary" 
                onClick={handleConfirmCreateProject}
                disabled={!newProjectName.trim()}
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default MainPage
