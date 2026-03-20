/**
 * Model Download Service - 模型下载服务
 * 支持从 Hugging Face 下载 GGUF 模型
 */
import { app } from 'electron'
import { join, basename, dirname } from 'path'
import { existsSync, mkdirSync, createWriteStream } from 'fs'
import { rename, unlink, stat } from 'fs/promises'
import type { IncomingMessage } from 'http'
import { get as httpGet } from 'http'
import { get as httpsGet } from 'https'
import log from 'electron-log/main'

export interface DownloadProgress {
  type: 'progress' | 'complete' | 'error' | 'started'
  percent: number
  downloaded: number
  total: number
  speed: number // bytes per second
  eta: number // seconds
  error?: string
  localPath?: string
}

export interface ModelDownloadTask {
  id: string
  url: string
  filename: string
  localPath: string
  status: 'pending' | 'downloading' | 'completed' | 'error' | 'cancelled'
  progress: DownloadProgress
  abort?: () => void
}

// PaddleOCR-VL 1.5 套件模型配置
export const PADDLE_OCR_MODELS = {
  'PaddleOCR-VL-1.5-Q4_K_M': {
    name: 'PaddleOCR-VL-1.5 Q4_K_M (主模型 + 视觉模块)',
    description: '平衡性能和精度的量化版本，自动配套下载视觉模块',
    size: '约 1.2GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5-Q4_K_M.gguf',
    filename: 'PaddleOCR-VL-1.5-Q4_K_M.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5-Q4_1.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5-Q4_1.gguf'
  },
  'PaddleOCR-VL-1.5-Q8_0': {
    name: 'PaddleOCR-VL-1.5 Q8_0 (主模型 + 视觉模块)',
    description: '高精度量化版本，自动配套下载视觉模块',
    size: '约 2.3GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5-Q8_0.gguf',
    filename: 'PaddleOCR-VL-1.5-Q8_0.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5-Q8_0.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5-Q8_0.gguf'
  },
  'PaddleOCR-VL-1.5-F16': {
    name: 'PaddleOCR-VL-1.5 F16 (全精度主模型 + 视觉模块)',
    description: '全精度版本（大显存），自动配套下载视觉模块',
    size: '约 4.0GB',
    url: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/PaddleOCR-VL-1.5.gguf',
    filename: 'PaddleOCR-VL-1.5.gguf',
    mmprojUrl: 'https://huggingface.co/octopusmegalopod/some-paddleocr1.5-vl-ggufs/resolve/main/mmproj-PaddleOCR-VL-1.5.gguf',
    mmprojFilename: 'mmproj-PaddleOCR-VL-1.5.gguf'
  }
}

// Qwen3 Embedding 模型配置
export const QWEN3_EMBEDDING_MODELS = {
  'Qwen3-Embedding-0.6B-Q8_0': {
    name: 'Qwen3-Embedding 0.6B Q8_0',
    description: '官方 GGUF 量化版本（推荐）',
    size: '约 610MB',
    url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf',
    filename: 'Qwen3-Embedding-0.6B-Q8_0.gguf'
  },
  'Qwen3-Embedding-0.6B-f16': {
    name: 'Qwen3-Embedding 0.6B f16',
    description: '官方全精度版本（体积较大）',
    size: '约 1.2GB',
    url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-f16.gguf',
    filename: 'Qwen3-Embedding-0.6B-f16.gguf'
  }
}

class ModelDownloadService {
  private static instance: ModelDownloadService
  private activeDownloads = new Map<string, ModelDownloadTask>()
  private modelsDir: string

  private constructor() {
    this.modelsDir = join(app.getPath('userData'), 'models')
    if (!existsSync(this.modelsDir)) {
      mkdirSync(this.modelsDir, { recursive: true })
    }
  }

  public static getInstance(): ModelDownloadService {
    if (!ModelDownloadService.instance) {
      ModelDownloadService.instance = new ModelDownloadService()
    }
    return ModelDownloadService.instance
  }

  /**
   * 获取模型存储目录
   */
  public getModelsDir(): string {
    return this.modelsDir
  }

  /**
   * 获取模型文件路径
   */
  public getModelPath(filename: string): string {
    return join(this.modelsDir, filename)
  }

  /**
   * 检查模型是否已下载
   */
  public isModelDownloaded(filename: string): boolean {
    const modelPath = this.getModelPath(filename)
    return existsSync(modelPath)
  }

  /**
   * 获取已下载模型的大小
   */
  public async getModelSize(filename: string): Promise<number> {
    const modelPath = this.getModelPath(filename)
    if (!existsSync(modelPath)) {
      return 0
    }
    try {
      const stats = await stat(modelPath)
      return stats.size
    } catch {
      return 0
    }
  }

  /**
   * 解析 Hugging Face URL
   */
  private parseHuggingFaceUrl(url: string): { author: string; model: string; filename: string } {
    const hfMatch = url.match(/huggingface\.co\/([^/]+)\/([^/]+)\/(?:resolve|blob)\/[^/]+\/(.+)/)
    
    if (hfMatch) {
      const pathWithQuery = hfMatch[3]
      const pathWithoutQuery = pathWithQuery.split('?')[0]
      return {
        author: hfMatch[1],
        model: hfMatch[2],
        filename: basename(pathWithoutQuery)
      }
    }

    // 如果无法解析，使用 URL 的最后一部分作为文件名
    return {
      author: 'external',
      model: 'unknown',
      filename: basename(url.split('?')[0])
    }
  }

  /**
   * 标准化 URL（将 blob 转换为 resolve）
   */
  private normalizeUrl(url: string): string {
    if (url.includes('huggingface.co') && url.includes('/blob/')) {
      return url.replace('/blob/', '/resolve/')
    }
    return url
  }

  private getHuggingFaceToken(): string | undefined {
    const candidates = [
      process.env.HF_TOKEN,
      process.env.HUGGINGFACE_TOKEN,
      process.env.HUGGING_FACE_HUB_TOKEN
    ]

    const token = candidates.find((item) => typeof item === 'string' && item.trim().length > 0)
    return token?.trim()
  }

  /**
   * 下载模型
   */
  public async downloadModel(
    url: string,
    onProgress?: (progress: DownloadProgress) => void
  ): Promise<ModelDownloadTask> {
    const normalizedUrl = this.normalizeUrl(url)
    const { filename } = this.parseHuggingFaceUrl(normalizedUrl)
    const localPath = this.getModelPath(filename)
    const taskId = `download_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`

    // 检查是否已存在
    if (existsSync(localPath)) {
      log.info(`Model already exists: ${filename}`)
      const task: ModelDownloadTask = {
        id: taskId,
        url: normalizedUrl,
        filename,
        localPath,
        status: 'completed',
        progress: {
          type: 'complete',
          percent: 100,
          downloaded: await this.getModelSize(filename),
          total: await this.getModelSize(filename),
          speed: 0,
          eta: 0,
          localPath
        }
      }
      return task
    }

    // 检查是否已在下载中
    const existingTask = this.activeDownloads.get(normalizedUrl)
    if (existingTask && existingTask.status === 'downloading') {
      log.info(`Download already in progress: ${filename}`)
      return existingTask
    }

    const task: ModelDownloadTask = {
      id: taskId,
      url: normalizedUrl,
      filename,
      localPath,
      status: 'pending',
      progress: {
        type: 'started',
        percent: 0,
        downloaded: 0,
        total: 0,
        speed: 0,
        eta: 0
      }
    }

    this.activeDownloads.set(normalizedUrl, task)

    try {
      await this.performDownload(task, onProgress)
      return task
    } catch (error) {
      task.status = 'error'
      task.progress.type = 'error'
      task.progress.error = error instanceof Error ? error.message : 'Unknown error'
      this.activeDownloads.delete(normalizedUrl)
      throw error
    }
  }

  /**
   * 执行下载
   */
  private async performDownload(
    task: ModelDownloadTask,
    onProgress?: (progress: DownloadProgress) => void
  ): Promise<void> {
    const { url, localPath } = task
    const tempPath = `${localPath}.tmp`
    const outputDir = dirname(localPath)

    if (!existsSync(outputDir)) {
      mkdirSync(outputDir, { recursive: true })
    }

    task.status = 'downloading'

    return new Promise((resolve, reject) => {
      let currentRequest: IncomingMessage | null = null
      let fileStream: ReturnType<typeof createWriteStream>
      let isAborted = false

      const cleanup = async () => {
        await new Promise<void>((done) => {
          if (fileStream) {
            fileStream.close(() => done())
          } else {
            done()
          }
        })
        await unlink(tempPath).catch(() => void 0)
      }

      // 设置中止函数
      task.abort = () => {
        isAborted = true
        currentRequest?.destroy()
        void cleanup()
        task.status = 'cancelled'
        this.activeDownloads.delete(url)
        reject(new Error('Download cancelled by user'))
      }

      const handleRedirect = (requestUrl: string, redirectCount = 0): void => {
        if (isAborted) return

        if (redirectCount > 10) {
          this.activeDownloads.delete(url)
          reject(new Error('Too many redirects'))
          return
        }

        const hfToken = this.getHuggingFaceToken()
        const options: {
          headers: Record<string, string>
        } = {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': '*/*'
          }
        }
        if (requestUrl.includes('huggingface.co') && hfToken) {
          options.headers.Authorization = `Bearer ${hfToken}`
        }

        const currentHttpModule = requestUrl.startsWith('https') ? httpsGet : httpGet

        currentHttpModule(requestUrl, options, (response) => {
          if (isAborted) return
          currentRequest = response

          // 处理重定向
          if ([301, 302, 307, 308].includes(response.statusCode || 0)) {
            const redirectUrl = response.headers.location
            if (redirectUrl) {
              const nextUrl = new URL(redirectUrl, requestUrl).toString()
              handleRedirect(nextUrl, redirectCount + 1)
            } else {
              this.activeDownloads.delete(url)
              reject(new Error('Redirect without location header'))
            }
            return
          }

          if (response.statusCode !== 200) {
            this.activeDownloads.delete(url)
            const statusCode = response.statusCode || 0
            if (statusCode === 401 || statusCode === 403) {
              reject(
                new Error(
                  `HTTP ${statusCode}: HuggingFace 访问被拒绝。请确认下载链接可公开访问，或设置环境变量 HF_TOKEN 后重试。URL: ${requestUrl}`
                )
              )
              return
            }
            reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`))
            return
          }

          const totalBytes = parseInt(response.headers['content-length'] ?? '0', 10)
          let downloadedBytes = 0
          let lastReportTime = Date.now()
          let lastReportedBytes = 0

          fileStream = createWriteStream(tempPath)

          response.on('data', (chunk: Buffer) => {
            downloadedBytes += chunk.length
            fileStream.write(chunk)

            const now = Date.now()
            const timeDiff = (now - lastReportTime) / 1000

            // 每 500ms 报告一次进度
            if (timeDiff >= 0.5) {
              const bytesDiff = downloadedBytes - lastReportedBytes
              const speedBytesPerSec = bytesDiff / timeDiff
              const percent = totalBytes ? Math.round((downloadedBytes / totalBytes) * 100) : 0
              const remainingBytes = totalBytes - downloadedBytes
              const etaSeconds = speedBytesPerSec > 0 ? Math.round(remainingBytes / speedBytesPerSec) : 0

              const progress: DownloadProgress = {
                type: 'progress',
                percent,
                downloaded: downloadedBytes,
                total: totalBytes,
                speed: speedBytesPerSec,
                eta: etaSeconds
              }

              task.progress = progress
              onProgress?.(progress)

              lastReportTime = now
              lastReportedBytes = downloadedBytes
            }
          })

          response.on('end', () => {
            if (isAborted) return

            if (totalBytes > 0 && downloadedBytes !== totalBytes) {
              void cleanup()
              this.activeDownloads.delete(url)
              reject(new Error(`Incomplete download: ${downloadedBytes}/${totalBytes} bytes`))
              return
            }

            fileStream.end()
            fileStream.on('finish', () => {
              void (async () => {
                try {
                  await rename(tempPath, localPath)
                  task.status = 'completed'
                  task.progress = {
                    type: 'complete',
                    percent: 100,
                    downloaded: downloadedBytes,
                    total: totalBytes,
                    speed: 0,
                    eta: 0,
                    localPath
                  }
                  onProgress?.(task.progress)
                  this.activeDownloads.delete(url)
                  log.info(`Model downloaded successfully: ${task.filename}`)
                  resolve()
                } catch (error) {
                  this.activeDownloads.delete(url)
                  reject(error instanceof Error ? error : new Error(String(error)))
                }
              })()
            })
          })

          response.on('error', (err) => {
            if (isAborted) return
            void cleanup()
            this.activeDownloads.delete(url)
            reject(err)
          })

          fileStream.on('error', (err) => {
            if (isAborted) return
            void cleanup()
            this.activeDownloads.delete(url)
            reject(err)
          })
        }).on('error', (err) => {
          if (isAborted) return
          this.activeDownloads.delete(url)
          reject(err)
        })
      }

      handleRedirect(url)
    })
  }

  /**
   * 取消下载
   */
  public cancelDownload(url: string): boolean {
    const task = this.activeDownloads.get(url)
    if (task && task.abort) {
      task.abort()
      return true
    }
    return false
  }

  /**
   * 获取所有活跃的下载任务
   */
  public getActiveDownloads(): ModelDownloadTask[] {
    return Array.from(this.activeDownloads.values())
  }

  /**
   * 获取特定下载任务
   */
  public getDownloadTask(url: string): ModelDownloadTask | undefined {
    return this.activeDownloads.get(url)
  }

  /**
   * 删除模型文件
   */
  public async deleteModel(filename: string): Promise<boolean> {
    const modelPath = this.getModelPath(filename)
    if (!existsSync(modelPath)) {
      return false
    }
    try {
      await unlink(modelPath)
      log.info(`Model deleted: ${filename}`)
      return true
    } catch (error) {
      log.error(`Failed to delete model: ${error}`)
      return false
    }
  }

  /**
   * 列出所有已下载的模型
   */
  public async listDownloadedModels(): Promise<{ filename: string; size: number; path: string }[]> {
    const models: { filename: string; size: number; path: string }[] = []
    
    if (!existsSync(this.modelsDir)) {
      return models
    }

    try {
      const files = await import('fs/promises').then(m => m.readdir(this.modelsDir))
      for (const file of files) {
        const filePath = join(this.modelsDir, file)
        const stats = await stat(filePath)
        if (stats.isFile() && file.endsWith('.gguf')) {
          models.push({
            filename: file,
            size: stats.size,
            path: filePath
          })
        }
      }
    } catch (error) {
      log.error(`Failed to list models: ${error}`)
    }

    return models
  }
}

export default ModelDownloadService
