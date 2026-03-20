import { useState } from 'react'
import './AddDocumentModal.css'

interface AddDocumentModalProps {
  projectId: string
  onClose: () => void
  onSuccess: () => void
}

function AddDocumentModal({ projectId, onClose, onSuccess }: AddDocumentModalProps) {
  const [selectedFiles, setSelectedFiles] = useState<Array<{ name: string; type: string; size: number; path: string }>>([])
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [outputDir, setOutputDir] = useState<string>('')
  const [uploadError, setUploadError] = useState<string>('')

  // 选择输出目录
  const handleSelectOutputDir = async () => {
    const dir = await window.api.file.selectDirectory()
    if (dir) {
      setOutputDir(dir)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(true)
  }

  const handleDragLeave = () => {
    setDragOver(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    setUploadError('')
    const files = Array.from(e.dataTransfer.files).filter(file =>
      file.type.startsWith('image/') ||
      file.type === 'application/pdf' ||
      file.type.includes('presentation') ||
      file.type.includes('document') ||
      file.type.includes('spreadsheet') ||
      file.type === 'text/html' ||
      file.type.startsWith('text/') ||
      file.name.match(/\.(txt|md|csv|json|html|htm|xls|xlsx|ppt|pptx|doc|docx)$/i)
    )
    const entries = files
      .map((file) => ({
        name: file.name,
        type: file.type || '',
        size: file.size || 0,
        path: (file as File & { path?: string }).path || ''
      }))
      .filter((file) => file.path)
    if (entries.length !== files.length) {
      setUploadError('检测到部分拖拽文件没有本地路径，请改用“点击选择”添加')
    }
    setSelectedFiles(prev => [...prev, ...entries])
  }

  const inferFileType = (filePath: string): string => {
    const lower = filePath.toLowerCase()
    if (lower.endsWith('.pdf')) return 'application/pdf'
    if (lower.endsWith('.png')) return 'image/png'
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
    if (lower.endsWith('.webp')) return 'image/webp'
    if (lower.endsWith('.bmp')) return 'image/bmp'
    if (lower.endsWith('.gif')) return 'image/gif'
    if (lower.endsWith('.ppt') || lower.endsWith('.pptx')) return 'application/presentation'
    if (lower.endsWith('.doc') || lower.endsWith('.docx')) return 'application/document'
    if (lower.endsWith('.xls') || lower.endsWith('.xlsx')) return 'application/spreadsheet'
    if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html'
    if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv') || lower.endsWith('.json')) return 'text/plain'
    return 'application/octet-stream'
  }

  const handleSelectFiles = async () => {
    setUploadError('')
    const filePaths = await window.api.file.selectFiles([
      { name: 'Documents', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'html', 'htm', 'txt', 'md', 'csv', 'json'] },
      { name: 'All Files', extensions: ['*'] }
    ])
    if (!filePaths || filePaths.length === 0) return

    const entries = filePaths.map((filePath: string) => {
      const name = filePath.split(/[\\/]/).pop() || filePath
      return {
        name,
        type: inferFileType(filePath),
        size: 0,
        path: filePath
      }
    })
    setSelectedFiles(prev => [...prev, ...entries])
  }

  const removeFile = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index))
  }

  const handleUpload = async () => {
    if (selectedFiles.length === 0) return

    setUploading(true)
    setUploadProgress(0)
    setUploadError('')

    try {
      const filePaths = selectedFiles.map(file => file.path).filter(Boolean)
      if (filePaths.length === 0) {
        throw new Error('未获取到文件路径，请使用“点击选择”重新添加文件')
      }
      
      if (outputDir) {
        // 使用批量添加并指定输出目录
        await window.api.document.addWithOutputDir(projectId, filePaths, outputDir)
        setUploadProgress(100)
      } else {
        // 逐个添加（使用默认输出目录）
        for (let i = 0; i < filePaths.length; i++) {
          await window.api.document.addOne(projectId, filePaths[i])
          setUploadProgress(((i + 1) / filePaths.length) * 100)
        }
      }
      onSuccess()
      onClose()
    } catch (error) {
      console.error('Failed to upload documents:', error)
      setUploadError(error instanceof Error ? error.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const formatFileSize = (size: number) => {
    if (size < 1024) return `${size} B`
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
    return `${(size / (1024 * 1024)).toFixed(1)} MB`
  }

  const getFileIcon = (type: string) => {
    if (type.startsWith('image/')) return '🖼️'
    if (type === 'application/pdf') return '📕'
    if (type.includes('presentation')) return '📊'
    return '📄'
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal add-document-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>添加文档</h2>
          <button className="modal-close" onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="20" height="20">
              <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        <div className="modal-body">
          {/* 拖拽上传区域 */}
          <div
            className={`upload-zone ${dragOver ? 'drag-over' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={handleSelectFiles}
          >
            <div className="upload-zone-content">
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="48" height="48">
                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              <p className="upload-zone-text">拖拽文件到此处，或点击选择</p>
              <p className="upload-zone-hint">支持 PDF、图片、PPT、Word、Excel、HTML及文本类型</p>
            </div>
          </div>
          {uploadError && (
            <div className="annotation" style={{ marginTop: 12, borderColor: '#ef4444', backgroundColor: '#fef2f2', color: '#b91c1c' }}>
              <span className="annotation-icon">⚠️</span>
              <span>{uploadError}</span>
            </div>
          )}

          {/* 已选择的文件列表 */}
          {selectedFiles.length > 0 && (
            <div className="file-list">
              <div className="file-list-header">
                <span>已选择 {selectedFiles.length} 个文件</span>
                <button
                  className="clear-files-btn"
                  onClick={() => setSelectedFiles([])}
                >
                  清空
                </button>
              </div>
              <div className="file-list-content">
                {selectedFiles.map((file, index) => (
                  <div key={index} className="file-item">
                    <span className="file-item-icon">{getFileIcon(file.type)}</span>
                    <div className="file-item-info">
                      <span className="file-item-name">{file.name}</span>
                      <span className="file-item-size">{formatFileSize(file.size)}</span>
                    </div>
                    <button
                      className="file-item-remove"
                      onClick={() => removeFile(index)}
                    >
                      <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
                        <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 上传进度 */}
          {uploading && (
            <div className="upload-progress">
              <div className="progress-bar">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${uploadProgress}%` }}
                ></div>
              </div>
              <span className="progress-text">正在处理... {Math.round(uploadProgress)}%</span>
            </div>
          )}

          {/* 输出目录选择 */}
          <div className="output-dir-section">
            <div className="section-title">
              <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
                <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2v11z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              <span>输出目录（可选）</span>
            </div>
            <div className="output-dir-input">
              <input
                type="text"
                value={outputDir}
                placeholder="不选择则使用默认目录"
                readOnly
              />
              <button className="btn btn-secondary" onClick={handleSelectOutputDir}>
                选择
              </button>
            </div>
            <p className="output-dir-hint">OCR识别后的Markdown文件将保存到此目录</p>
          </div>

          {/* OCR 说明 */}
          <div className="annotation">
            <span className="annotation-icon">💡</span>
            <span>文档上传后将自动进行OCR识别处理，请耐心等待</span>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose} disabled={uploading}>
            取消
          </button>
          <button
            className="btn btn-primary"
            onClick={handleUpload}
            disabled={selectedFiles.length === 0 || uploading}
          >
            {uploading ? (
              <>
                <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }}></span>
                上传中...
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="16" height="16">
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                开始上传
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

export default AddDocumentModal
