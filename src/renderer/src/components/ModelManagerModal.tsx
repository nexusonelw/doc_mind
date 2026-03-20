/**
 * ModelManagerModal - 模型管理弹窗
 * 支持下载 PaddleOCR-VL 和 Qwen3 Embedding 模型
 */
import { useState, useEffect, useCallback } from 'react'
import './ModelManagerModal.css'

interface ModelInfo {
  id: string
  name: string
  description: string
  size: string
  url: string
  filename: string
  type: 'ocr' | 'embedding'
  mmprojUrl?: string
  mmprojFilename?: string
}

interface DownloadProgress {
  type: 'progress' | 'complete' | 'error' | 'started'
  percent: number
  downloaded: number
  total: number
  speed: number
  eta: number
  error?: string
  localPath?: string
}

interface ModelStatus {
  filename: string
  isDownloaded: boolean
  size: number
  downloadProgress?: DownloadProgress
  partsProgress?: Record<string, DownloadProgress>
}

interface ModelManagerModalProps {
  onClose: () => void
}

// PaddleOCR-VL 1.5 模型列表 (自动配套下载视觉模块)
const PADDLE_OCR_MODELS: ModelInfo[] = [
  {
    id: 'PaddleOCR-VL-1.5-Q4_K_M',
    name: 'PaddleOCR-VL-1.5 Q4_K_M',
    description: '平衡性能和精度的量化版本（自动配套下载视觉模块）',
    size: '约 1.2GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5-Q4_K_M.gguf',
    filename: 'PaddleOCR-VL-1.5-Q4_K_M.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5-Q4_1.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5-Q4_1.gguf',
    type: 'ocr'
  },
  {
    id: 'PaddleOCR-VL-1.5-Q8_0',
    name: 'PaddleOCR-VL-1.5 Q8_0',
    description: '高精度版本（自动配套下载视觉模块）',
    size: '约 2.3GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5-Q8_0.gguf',
    filename: 'PaddleOCR-VL-1.5-Q8_0.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5-Q8_0.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5-Q8_0.gguf',
    type: 'ocr'
  },
  {
    id: 'PaddleOCR-VL-1.5-F16',
    name: 'PaddleOCR-VL-1.5 F16',
    description: '全精度模型，适合大显存设备（自动配套下载视觉模块）',
    size: '约 4.0GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5.gguf',
    filename: 'PaddleOCR-VL-1.5.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5.gguf',
    type: 'ocr'
  }
]

// Qwen3 Embedding 模型列表
const QWEN3_EMBEDDING_MODELS: ModelInfo[] = [
  {
    id: 'Qwen3-Embedding-0.6B-Q8_0',
    name: 'Qwen3-Embedding 0.6B Q8_0',
    description: '官方 GGUF 量化版本（推荐）',
    size: '约 610MB',
    url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf',
    filename: 'Qwen3-Embedding-0.6B-Q8_0.gguf',
    type: 'embedding'
  },
  {
    id: 'Qwen3-Embedding-0.6B-f16',
    name: 'Qwen3-Embedding 0.6B f16',
    description: '官方全精度版本（体积较大）',
    size: '约 1.2GB',
    url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-f16.gguf',
    filename: 'Qwen3-Embedding-0.6B-f16.gguf',
    type: 'embedding'
  }
]

function ModelManagerModal({ onClose }: ModelManagerModalProps) {
  const [activeTab, setActiveTab] = useState<'ocr' | 'embedding'>('ocr')
  const [modelStatuses, setModelStatuses] = useState<Map<string, ModelStatus>>(new Map())
  const [downloadingModels, setDownloadingModels] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [modelsDir, setModelsDir] = useState<string>('加载中...')

  // 格式化文件大小
  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
  }

  // 格式化速度
  const formatSpeed = (bytesPerSec: number): string => {
    return formatFileSize(bytesPerSec) + '/s'
  }

  // 格式化时间
  const formatTime = (seconds: number): string => {
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${minutes}m${secs}s`
  }

  // 加载模型状态
  const loadModelStatuses = useCallback(async () => {
    try {
      const allModels = [...PADDLE_OCR_MODELS, ...QWEN3_EMBEDDING_MODELS]
      const statuses = new Map<string, ModelStatus>()

      for (const model of allModels) {
        const isMainDownloaded = await window.api.model.isDownloaded(model.filename)
        const mainSize = isMainDownloaded ? await window.api.model.getSize(model.filename) : 0

        let isMmprojDownloaded = true
        let mmprojSize = 0
        if (model.mmprojFilename) {
          isMmprojDownloaded = await window.api.model.isDownloaded(model.mmprojFilename)
          mmprojSize = isMmprojDownloaded ? await window.api.model.getSize(model.mmprojFilename) : 0
        }

        statuses.set(model.id, {
          filename: model.filename,
          isDownloaded: isMainDownloaded && isMmprojDownloaded,
          size: mainSize + mmprojSize,
          partsProgress: {}
        })
      }

      setModelStatuses(statuses)

      // 获取模型存储目录
      if (window.api.model.getModelsDir) {
        try {
          const dir = await window.api.model.getModelsDir()
          if (dir) setModelsDir(dir)
        } catch (e) {
          console.error('Failed to get models dir:', e)
        }
      }
    } catch (error) {
      console.error('Failed to load model statuses:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadModelStatuses()
  }, [loadModelStatuses])

  // 监听下载进度
  useEffect(() => {
    const handleProgress = (data: { url: string; progress: DownloadProgress }) => {
      const allModels = [...PADDLE_OCR_MODELS, ...QWEN3_EMBEDDING_MODELS]
      const model = allModels.find(m => m.url === data.url || m.mmprojUrl === data.url)
      if (!model) return

      setModelStatuses(prev => {
        const newStatuses = new Map(prev)
        const status = newStatuses.get(model.id) || {
          filename: model.filename,
          isDownloaded: false,
          size: 0,
          partsProgress: {}
        }
        
        const isMmproj = data.url === model.mmprojUrl
        const partKey = isMmproj ? 'mmproj' : 'main'
        
        status.partsProgress = status.partsProgress || {}
        status.partsProgress[partKey] = data.progress

        // 合并计算总进度
        let totalDownloaded = 0
        let totalSize = 0
        let totalSpeed = 0
        let isError = false
        let errorMsg = ''
        
        const mainP = status.partsProgress['main']
        const mmprojP = status.partsProgress['mmproj']

        if (mainP) {
          totalDownloaded += mainP.downloaded
          totalSize += mainP.total || 0
          totalSpeed += mainP.speed || 0
          if (mainP.type === 'error') { isError = true; errorMsg = mainP.error || '下载主模型失败' }
        }
        if (mmprojP) {
          totalDownloaded += mmprojP.downloaded
          totalSize += mmprojP.total || 0
          totalSpeed += mmprojP.speed || 0
          if (mmprojP.type === 'error') { isError = true; errorMsg = mmprojP.error || '下载视觉模块失败' }
        }

        const percent = totalSize > 0 ? Math.round((totalDownloaded / totalSize) * 100) : 0
        const eta = totalSpeed > 0 ? Math.round((totalSize - totalDownloaded) / totalSpeed) : 0
        
        let combinedType: 'progress' | 'complete' | 'error' | 'started' = 'progress'
        if (isError) {
          combinedType = 'error'
        } else {
          const mainComplete = mainP?.type === 'complete'
          const mmprojComplete = model.mmprojUrl ? mmprojP?.type === 'complete' : true
          if (mainComplete && mmprojComplete) {
            combinedType = 'complete'
          }
        }

        status.downloadProgress = {
          type: combinedType,
          percent,
          downloaded: totalDownloaded,
          total: totalSize,
          speed: totalSpeed,
          eta,
          error: errorMsg
        }

        if (combinedType === 'complete') {
          status.isDownloaded = true
          status.size = totalDownloaded
        }

        newStatuses.set(model.id, status)
        
        if (combinedType === 'complete' || combinedType === 'error') {
          setDownloadingModels(prevSet => {
            const newSet = new Set(prevSet)
            newSet.delete(model.id)
            return newSet
          })
        }
        
        return newStatuses
      })
    }

    window.api.model.onDownloadProgress(handleProgress)
    return () => {}
  }, [])

  // 下载模型（主文件与视觉模块一同下载）
  const handleDownload = async (model: ModelInfo) => {
    try {
      setDownloadingModels(prev => new Set(prev).add(model.id))
      // 按顺序下载，避免网速抢占导致界面进度条抖动混乱
      const res1 = await window.api.model.download(model.url)
      if (!res1?.success) {
        throw new Error(res1?.error || '主模型下载失败')
      }

      if (model.mmprojUrl) {
        const res2 = await window.api.model.download(model.mmprojUrl)
        if (!res2?.success) {
          throw new Error(res2?.error || '视觉模块下载失败')
        }
      }
    } catch (error) {
      console.error('Failed to download model:', error)
      setModelStatuses(prev => {
        const newStatuses = new Map(prev)
        const status = newStatuses.get(model.id) || {
          filename: model.filename,
          isDownloaded: false,
          size: 0
        }
        status.downloadProgress = {
          type: 'error',
          percent: 0,
          downloaded: 0,
          total: 0,
          speed: 0,
          eta: 0,
          error: error instanceof Error ? error.message : '模型下载失败'
        }
        newStatuses.set(model.id, status)
        return newStatuses
      })
      setDownloadingModels(prev => {
        const newSet = new Set(prev)
        newSet.delete(model.id)
        return newSet
      })
    }
  }

  // 删除模型及其视觉模块
  const handleDelete = async (model: ModelInfo) => {
    try {
      await window.api.model.delete(model.filename)
      if (model.mmprojFilename) {
        await window.api.model.delete(model.mmprojFilename)
      }
      
      setModelStatuses(prev => {
        const newStatuses = new Map(prev)
        const status = newStatuses.get(model.id)
        if (status) {
          status.isDownloaded = false
          status.size = 0
          status.downloadProgress = undefined
          status.partsProgress = {}
          newStatuses.set(model.id, status)
        }
        return newStatuses
      })
    } catch (error) {
      console.error('Failed to delete model:', error)
    }
  }

  // 渲染模型卡片
  const renderModelCard = (model: ModelInfo) => {
    const status = modelStatuses.get(model.id)
    const isDownloading = downloadingModels.has(model.id)
    const progress = status?.downloadProgress

    return (
      <div key={model.id} className="model-card">
        <div className="model-card-header">
          <div className="model-name">{model.name}</div>
          <div className="model-size">{model.size}</div>
        </div>
        <div className="model-description">{model.description}</div>
        
        {status?.isDownloaded ? (
          <div className="model-status downloaded">
            <span className="status-icon">✓</span>
            <span className="status-text">已下载 ({formatFileSize(status.size)})</span>
          </div>
        ) : (
          <div className="model-status not-downloaded">
            <span className="status-icon">○</span>
            <span className="status-text">未下载</span>
          </div>
        )}

        {isDownloading && progress && progress.type === 'progress' && (
          <div className="download-progress">
            <div className="progress-bar">
              <div 
                className="progress-fill" 
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            <div className="progress-info">
              <span>{progress.percent}%</span>
              <span>{formatFileSize(progress.downloaded)} / {formatFileSize(progress.total)}</span>
              <span>{formatSpeed(progress.speed)}</span>
              <span>ETA: {formatTime(progress.eta)}</span>
            </div>
          </div>
        )}
        {progress?.type === 'error' && (
          <div className="model-status not-downloaded" style={{ backgroundColor: '#fee2e2', color: '#b91c1c' }}>
            <span className="status-icon">!</span>
            <span className="status-text">{progress.error || '下载失败'}</span>
          </div>
        )}

        <div className="model-actions">
          {status?.isDownloaded ? (
            <button 
              className="btn btn-danger"
              onClick={() => handleDelete(model)}
            >
              删除
            </button>
          ) : (
            <button 
              className="btn btn-primary"
              onClick={() => handleDownload(model)}
              disabled={isDownloading}
            >
              {isDownloading ? '下载中...' : '下载套件'}
            </button>
          )}
        </div>
      </div>
    )
  }

  const currentModels = activeTab === 'ocr' ? PADDLE_OCR_MODELS : QWEN3_EMBEDDING_MODELS

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal model-manager-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">模型管理</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">
          {/* 标签页切换 */}
          <div className="model-tabs">
            <button 
              className={`model-tab ${activeTab === 'ocr' ? 'active' : ''}`}
              onClick={() => setActiveTab('ocr')}
            >
              OCR 模型 (PaddleOCR-VL)
            </button>
            <button 
              className={`model-tab ${activeTab === 'embedding' ? 'active' : ''}`}
              onClick={() => setActiveTab('embedding')}
            >
              向量模型 (Qwen3)
            </button>
          </div>

          {/* 模型列表 */}
          <div className="model-list">
            {loading ? (
              <div className="loading-state">
                <div className="spinner"></div>
                <span>加载中...</span>
              </div>
            ) : (
              currentModels.map(renderModelCard)
            )}
          </div>

          {/* 说明信息 */}
          <div className="model-info">
            <div className="info-item">
              <span className="info-label">存储位置:</span>
              <span className="info-value">{modelsDir}</span>
            </div>
            <div className="info-item">
              <span className="info-label">说明:</span>
              <span className="info-value">
                {activeTab === 'ocr' 
                  ? '点击下载套件将同时拉取 OCR 主模型与其依赖的视觉模块(mmproj)。'
                  : 'Qwen3 Embedding 用于将文本转换为向量进行语义检索。'
                }
              </span>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}

export default ModelManagerModal
