import { useState, useEffect } from 'react'
import './SettingsModal.css'

interface Provider {
  id: string
  name: string
  apiUrl: string
  defaultModel?: string
}

interface Settings {
  provider: string
  apiUrl: string
  apiKey: string
  model: string
  temperature: number
  maxTokens: number
  providers: Provider[]
  embeddingModel: string
  embeddingProvider: string
  embeddingDimension: number
  ocrMode: 'local'
  ocrTemperature: number
  ocrRepeatPenalty: number
  ocrCachePrompt: boolean
  ocrContextSize: number
  ocrRenderDpi: number
  ocrParallelSlots: number
  ocrTimeout: number
  officePath: string
  systemPrompt: string
}

interface SettingsModalProps {
  onClose: () => void
}

function SettingsModal({ onClose }: SettingsModalProps) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [providers, setProviders] = useState<Provider[]>([])
  const [downloadedModels, setDownloadedModels] = useState<{filename: string; size: number; path: string}[]>([])
  const [activeTab, setActiveTab] = useState('provider')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)
  const [downloadingOffice, setDownloadingOffice] = useState(false)
  const [officeProgress, setOfficeProgress] = useState(0)

  useEffect(() => {
    window.api.ocr.onLibreOfficeProgress((progress) => {
      setOfficeProgress(progress)
    })
  }, [])

  useEffect(() => {
    loadSettings()
  }, [])

  const loadSettings = async () => {
    try {
      const [settingsData, providersData, modelsData] = await Promise.all([
        window.api.settings.get(),
        window.api.settings.getProviders(),
        window.api.model.listDownloaded()
      ])
      setSettings(settingsData)
      setProviders(providersData)
      setDownloadedModels(modelsData || [])
    } catch (error) {
      console.error('Failed to load settings:', error)
    }
  }

  const handleSave = async () => {
    if (!settings) return
    
    setSaving(true)
    setTestResult(null)
    try {
      await window.api.settings.set(settings)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (error) {
      console.error('Failed to save settings:', error)
    } finally {
      setSaving(false)
    }
  }

  const handleTestConnection = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const result = await window.api.llm.testConnection()
      setTestResult({
        success: result.success,
        message: result.success ? '连接成功！' : (result.error || '连接失败')
      })
    } catch (error) {
      setTestResult({
        success: false,
        message: '连接测试失败'
      })
    } finally {
      setTesting(false)
    }
  }

  const updateSetting = (key: keyof Settings, value: any) => {
    if (!settings) return
    
    // 如果选择了新的服务商，自动更新API地址
    if (key === 'provider') {
      const provider = providers.find(p => p.id === value)
      if (provider) {
        setSettings({
          ...settings,
          provider: value,
          apiUrl: provider.apiUrl,
          model: provider.defaultModel || ''
        })
        return
      }
    }

    // 选择本地 gguf 向量模型时，自动切换到 local provider
    if (key === 'embeddingModel') {
      const isLocal = typeof value === 'string' && value.toLowerCase().endsWith('.gguf')
      setSettings({
        ...settings,
        embeddingModel: value,
        embeddingProvider: isLocal ? 'local' : 'ollama'
      })
      return
    }
    
    setSettings({ ...settings, [key]: value })
  }

  if (!settings) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal settings-modal" onClick={e => e.stopPropagation()}>
          <div className="modal-loading">加载中...</div>
        </div>
      </div>
    )
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal settings-modal settings-modal-large" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>⚙️ 设置</h2>
          <button className="modal-close" onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="20" height="20">
              <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`settings-tab ${activeTab === 'provider' ? 'active' : ''}`}
            onClick={() => setActiveTab('provider')}
          >
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            大模型
          </button>
          <button
            className={`settings-tab ${activeTab === 'ocr' ? 'active' : ''}`}
            onClick={() => setActiveTab('ocr')}
          >
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
              <rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor" strokeWidth="2"/>
              <path d="M7 7h10M7 12h10M7 17h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            OCR设置
          </button>
          <button
            className={`settings-tab ${activeTab === 'vector' ? 'active' : ''}`}
            onClick={() => setActiveTab('vector')}
          >
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
              <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2"/>
              <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            向量模型
          </button>
          <button
            className={`settings-tab ${activeTab === 'advanced' ? 'active' : ''}`}
            onClick={() => setActiveTab('advanced')}
          >
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
              <path d="M12 15a3 3 0 100-6 3 3 0 000 6z" stroke="currentColor" strokeWidth="2"/>
              <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z" stroke="currentColor" strokeWidth="2"/>
            </svg>
            高级
          </button>
        </div>

        <div className="modal-body settings-body">
          {activeTab === 'provider' && (
            <div className="settings-section">
              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">服务商</span>
                  <span className="label-desc">选择AI模型服务商</span>
                </label>
                <select
                  className="input"
                  value={settings.provider}
                  onChange={e => updateSetting('provider', e.target.value)}
                >
                  {providers.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">API 地址</span>
                  <span className="label-desc">服务商提供的API端点</span>
                </label>
                <input
                  type="text"
                  className="input"
                  value={settings.apiUrl}
                  onChange={e => updateSetting('apiUrl', e.target.value)}
                  placeholder="https://api.openai.com/v1"
                />
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">API Key</span>
                  <span className="label-desc">用于身份验证的密钥</span>
                </label>
                <input
                  type="password"
                  className="input"
                  value={settings.apiKey}
                  onChange={e => updateSetting('apiKey', e.target.value)}
                  placeholder="sk-..."
                />
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">模型名称</span>
                  <span className="label-desc">要使用的AI模型</span>
                </label>
                <input
                  type="text"
                  className="input"
                  value={settings.model}
                  onChange={e => updateSetting('model', e.target.value)}
                  placeholder="gpt-4o-mini"
                />
              </div>

              <div className="settings-group settings-row">
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">Temperature</span>
                    <span className="label-desc">创造性控制 (0-2)</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="0"
                    max="2"
                    step="0.1"
                    value={settings.temperature}
                    onChange={e => updateSetting('temperature', parseFloat(e.target.value))}
                  />
                </div>
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">Max Tokens</span>
                    <span className="label-desc">最大输出长度</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="100"
                    max="32000"
                    step="100"
                    value={settings.maxTokens}
                    onChange={e => updateSetting('maxTokens', parseInt(e.target.value))}
                  />
                </div>
              </div>

              <div className="settings-actions">
                <button 
                  className="btn btn-secondary" 
                  onClick={handleTestConnection}
                  disabled={testing || !settings.apiKey}
                >
                  {testing ? '测试中...' : '测试连接'}
                </button>
                {testResult && (
                  <span className={`test-result ${testResult.success ? 'success' : 'error'}`}>
                    {testResult.message}
                  </span>
                )}
              </div>
            </div>
          )}

          {activeTab === 'ocr' && (
            <div className="settings-section">
              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">OCR 模型</span>
                  <span className="label-desc">选择本地 OCR 视觉模型</span>
                </label>
                <select
                  className="input"
                  value={settings.ocrMode}
                  onChange={e => updateSetting('ocrMode', e.target.value)}
                >
                  <option value="local">纯本地部署 (默认搜索目录中的模型)</option>
                  {downloadedModels && downloadedModels
                    .filter(m => m.filename.toLowerCase().includes('paddleocr') && !m.filename.toLowerCase().includes('mmproj'))
                    .map(m => (
                      <option key={m.filename} value={m.filename}>已下载: {m.filename}</option>
                  ))}
                </select>
              </div>

              <div className="settings-group settings-row">
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">Temperature (温度)</span>
                    <span className="label-desc">控制输出的随机性 (推荐 0.1)</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="0"
                    max="2"
                    step="0.05"
                    value={settings.ocrTemperature}
                    onChange={e => updateSetting('ocrTemperature', parseFloat(e.target.value))}
                  />
                </div>
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">Repeat Penalty (重复惩罚)</span>
                    <span className="label-desc">防止输出复读机死循环 (推荐 3)</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="1.0"
                    max="5.0"
                    step="0.05"
                    value={settings.ocrRepeatPenalty}
                    onChange={e => updateSetting('ocrRepeatPenalty', parseFloat(e.target.value))}
                  />
                </div>
              </div>

              <div className="settings-group settings-row">
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">上下文窗口 (Context Size)</span>
                    <span className="label-desc">控制最大显存/内存占用 (推荐 8192)</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="2048"
                    max="32768"
                    step="1024"
                    value={settings.ocrContextSize}
                    onChange={e => updateSetting('ocrContextSize', parseInt(e.target.value))}
                  />
                </div>
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">PDF 渲染 DPI</span>
                    <span className="label-desc">数值越大越清晰但更慢 (推荐 400)</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="72"
                    max="600"
                    step="1"
                    value={settings.ocrRenderDpi}
                    onChange={e => updateSetting('ocrRenderDpi', parseInt(e.target.value))}
                  />
                </div>
              </div>

              <div className="settings-group settings-row">
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">并发槽位 (Parallel Slots)</span>
                    <span className="label-desc">多槽位更快但更占内存，默认 1</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="1"
                    max="8"
                    step="1"
                    value={settings.ocrParallelSlots}
                    onChange={e => updateSetting('ocrParallelSlots', parseInt(e.target.value))}
                  />
                </div>
                <div className="settings-group-half">
                  <label className="settings-label">
                    <span className="label-text">识别超时时间 (秒)</span>
                    <span className="label-desc">单页/单图最大等待时长，默认 300</span>
                  </label>
                  <input
                    type="number"
                    className="input"
                    min="30"
                    max="1800"
                    step="10"
                    value={settings.ocrTimeout}
                    onChange={e => updateSetting('ocrTimeout', parseInt(e.target.value))}
                  />
                </div>
              </div>

              <div className="settings-group">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={settings.ocrCachePrompt}
                    onChange={e => updateSetting('ocrCachePrompt', e.target.checked)}
                  />
                  <span>启用提示词缓存 (大批量识别导致报错时请关闭)</span>
                </label>
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">LibreOffice 路径 (用于 Office 文件转换)</span>
                  <span className="label-desc">如果为空则使用系统默认环境变量。点击自动下载会将便携版部署到此目录中。</span>
                </label>
                <div className="input-wrapper" style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="input"
                    value={settings.officePath || ''}
                    onChange={e => updateSetting('officePath', e.target.value)}
                    placeholder="可执行文件路径或自动下载的目标目录..."
                  />
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      let targetDir = settings.officePath
                      if (!targetDir) {
                        const selectedDir = await window.api.file.selectDirectory()
                        if (!selectedDir) return
                        targetDir = selectedDir
                        updateSetting('officePath', targetDir)
                      }
                      setDownloadingOffice(true)
                      setOfficeProgress(0)
                      try {
                        const res = await window.api.ocr.downloadLibreOffice(targetDir)
                        if (res.success && res.path) {
                          updateSetting('officePath', res.path)
                          alert('LibreOffice 下载并部署成功！')
                        } else {
                          alert('下载失败: ' + res.error)
                        }
                      } catch {
                        alert('下载发生错误')
                      } finally {
                        setDownloadingOffice(false)
                      }
                    }}
                    disabled={downloadingOffice}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {downloadingOffice ? `下载/部署 ${officeProgress}%` : '自动下载'}
                  </button>
                </div>
              </div>

              <div className="settings-info-box">
                <div className="info-icon">💡</div>
                <div className="info-content">
                  <strong>纯本地 OCR 说明</strong>
                  <p>
                    当前系统使用纯本地的 PaddleOCR-VL 模型，所有数据完全在本地处理，绝对保护您的隐私安全。支持 PDF、图片等多种格式的高精度识别。请确保已在「模型管理」中下载了 PaddleOCR 主模型及配套视觉模块。
                  </p>
                  <p style={{ marginTop: '8px', color: '#b45309' }}>
                    <strong>常见问题：</strong>如果识别结果出现大量重复的数学公式或无关英文（如&quot;The quick brown fox&quot;），这是大模型遇到不清晰图片时典型的“幻觉”现象。建议：<strong>1. 将PDF渲染DPI提高至200或300；2. 适当调高Repeat Penalty（如1.2或1.25）。</strong>
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'vector' && (
            <div className="settings-section">
              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">向量模型</span>
                  <span className="label-desc">用于文档语义检索的Embedding模型</span>
                </label>
                <select
                  className="input"
                  value={settings.embeddingModel}
                  onChange={e => updateSetting('embeddingModel', e.target.value)}
                >
                  <option value="qwen3-embedding:0.6b">Qwen3-Embedding 0.6B (推荐)</option>
                  <option value="nomic-embed-text">Nomic Embed Text</option>
                  <option value="mxbai-embed-large">Mxbai Embed Large</option>
                  {downloadedModels && downloadedModels
                    .filter(m => m.filename.toLowerCase().includes('embedding'))
                    .map(m => (
                      <option key={m.filename} value={m.filename}>本地: {m.filename}</option>
                  ))}
                </select>
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">向量维度</span>
                  <span className="label-desc">Embedding向量的维度</span>
                </label>
                <select
                  className="input"
                  value={settings.embeddingDimension}
                  onChange={e => updateSetting('embeddingDimension', parseInt(e.target.value))}
                >
                  <option value="512">512 维</option>
                  <option value="768">768 维</option>
                  <option value="1024">1024 维</option>
                  <option value="1536">1536 维</option>
                </select>
              </div>

              <div className="settings-info-box">
                <div className="info-icon">💡</div>
                <div className="info-content">
                  <strong>向量模型说明</strong>
                  <p>
                    推荐使用 <strong>Qwen3-Embedding-0.6B</strong>，这是阿里最新发布的向量化模型，
                    体积小（仅几十MB），效果好。支持Ollama本地运行。
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'advanced' && (
            <div className="settings-section">
              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">系统提示词</span>
                  <span className="label-desc">AI助手的系统角色设定</span>
                </label>
                <textarea
                  className="input textarea"
                  rows={4}
                  value={settings.systemPrompt}
                  onChange={e => updateSetting('systemPrompt', e.target.value)}
                  placeholder="你是一个专业的文档问答助手..."
                />
              </div>

              <div className="settings-group">
                <label className="settings-label">
                  <span className="label-text">上下文窗口</span>
                  <span className="label-desc">保留的对话历史条数</span>
                </label>
                <input
                  type="number"
                  className="input"
                  min="1"
                  max="50"
                  value={settings.maxTokens}
                  onChange={e => updateSetting('maxTokens', parseInt(e.target.value))}
                />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          <button 
            className="btn btn-primary" 
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? '保存中...' : saved ? '✓ 已保存' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default SettingsModal
